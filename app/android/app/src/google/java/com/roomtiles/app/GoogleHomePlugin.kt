package com.roomtiles.app

import android.app.ActivityManager
import android.content.Context
import androidx.activity.ComponentActivity
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.home.ConnectivityState
import com.google.home.DeviceType
import com.google.home.FactoryRegistry
import com.google.home.Home
import com.google.home.HomeClient
import com.google.home.HomeConfig
import com.google.home.HomeDevice
import com.google.home.PermissionsResultStatus
import com.google.home.PermissionsState
import com.google.home.Room
import com.google.home.Structure
import com.google.home.moveDevicesToRoom
import com.google.home.Trait
import com.google.home.google.ExtendedOperationalState
import com.google.home.google.GoogleDoorDevice
import com.google.home.google.GoogleGenericSensorDevice
import com.google.home.google.GoogleWindowDevice
import com.google.home.google.GoogleSceneDevice
import com.google.home.google.OpenClose
import com.google.home.google.Scene
import com.google.home.matter.standard.BooleanState
import com.google.home.matter.standard.ColorControl
import com.google.home.matter.standard.ContactSensorDevice
import com.google.home.matter.standard.ColorControlTrait
import com.google.home.matter.standard.ColorTemperatureLightDevice
import com.google.home.matter.standard.DimmableLightDevice
import com.google.home.matter.standard.DishwasherDevice
import com.google.home.matter.standard.DimmablePlugInUnitDevice
import com.google.home.matter.standard.DoorLock
import com.google.home.matter.standard.DoorLockDevice
import com.google.home.matter.standard.DoorLockTrait
import com.google.home.matter.standard.ExtendedColorLightDevice
import com.google.home.matter.standard.FanControl
import com.google.home.matter.standard.FanDevice
import com.google.home.matter.standard.LaundryDryerDevice
import com.google.home.matter.standard.LaundryWasherDevice
import com.google.home.matter.standard.LevelControl
import com.google.home.matter.standard.LevelControlTrait
import com.google.home.matter.standard.OnOff
import com.google.home.matter.standard.OnOffLightDevice
import com.google.home.matter.standard.OnOffLightSwitchDevice
import com.google.home.matter.standard.OnOffPluginUnitDevice
import com.google.home.matter.standard.OperationalState
import com.google.home.matter.standard.OperationalStateTrait
import com.google.home.matter.standard.Thermostat
import com.google.home.matter.standard.ThermostatDevice
import com.google.home.matter.standard.ThermostatTrait
import com.google.home.matter.standard.WindowCovering
import com.google.home.matter.standard.WindowCoveringDevice
import com.google.home.matter.standard.BasicInformation
import com.google.home.matter.standard.PowerSource
import com.google.home.matter.standard.RoboticVacuumCleanerDevice
import com.google.home.matter.standard.RvcCleanMode
import com.google.home.matter.standard.RvcOperationalState
import com.google.home.matter.standard.RvcRunMode
import com.google.home.matter.standard.ServiceArea
import com.google.home.matter.standard.ServiceAreaTrait
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull

/**
 * A Google home (the Google Home APIs) for the app's page: the home as plain
 * data - its rooms, and each device's Matter traits in Matter's own units -
 * then every change to a device, and commands back. The page turns it into
 * the dashboard's HA-shaped home (frontend/src/host/google-home.ts: the JSON
 * here is its GoogleHome / GoogleDevice / GoogleCommand - keep them alike).
 */
@CapacitorPlugin(name = "GoogleHome")
class GoogleHomePlugin : Plugin() {

    companion object {
        /** The device types and traits Room Tiles reads (others aren't handed over at all). */
        private val registry = FactoryRegistry(
            traits = listOf(OnOff, LevelControl, ColorControl, FanControl, WindowCovering, DoorLock, Thermostat, OperationalState, ExtendedOperationalState, Scene, BooleanState, OpenClose,
                // (robot vacuums: what it does, its modes, its rooms; the maker - some vacuums act alike; battery)
                RvcOperationalState, RvcRunMode, RvcCleanMode, ServiceArea, BasicInformation, PowerSource),
            types = listOf(
                OnOffLightDevice, DimmableLightDevice, ColorTemperatureLightDevice, ExtendedColorLightDevice,
                OnOffPluginUnitDevice, DimmablePlugInUnitDevice, OnOffLightSwitchDevice,
                FanDevice, WindowCoveringDevice, DoorLockDevice, ThermostatDevice,
                LaundryWasherDevice, LaundryDryerDevice, DishwasherDevice,
                GoogleSceneDevice, RoboticVacuumCleanerDevice,
                // (door / window sensors: what empties a finished washer, a sensor tile)
                ContactSensorDevice, GoogleDoorDevice, GoogleWindowDevice, GoogleGenericSensorDevice,
            ),
        )

        @Volatile private var client: HomeClient? = null

        /** One Home client for the app (the Home APIs allow one at a time). */
        fun client(context: Context): HomeClient =
            client ?: synchronized(this) {
                client ?: Home.getClient(
                    context.applicationContext,
                    HomeConfig(coroutineContext = Dispatchers.IO, factoryRegistry = registry),
                ).also { client = it }
            }

        /** Google's permission screen needs the activity, before it starts (MainActivity.onCreate). */
        @JvmStatic
        fun register(activity: ComponentActivity) {
            client(activity).registerActivityResultCallerForPermissions(activity)
        }
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var watching: List<Job> = emptyList()
    private val devices = mutableMapOf<String, HomeDevice>()
    private var structure: Structure? = null
    /** what read() handed over: the rooms, and each device with its room and name ("home" when they change) */
    private var roomsSeen: Set<String> = emptySet()
    private var devicesSeen: Set<String> = emptySet()

    private fun home() = client(context)

    /** `secret`: the call carried a lock's PIN - only the error's kind is
     *  logged and handed back, never its message (it might quote the call) */
    private fun fail(call: PluginCall, e: Throwable, secret: Boolean = false, what: String = "") {
        val said = if (secret) null else e.message
        android.util.Log.w("RoomTilesGoogle", "${call.methodName}${if (what.isEmpty()) "" else " ($what)"} failed: ${e.javaClass.name}" + (said?.let { ": $it" } ?: ""))
        call.reject(said ?: e.javaClass.simpleName)
    }

    /** {available}: Google Home can work here: Google Play services is on
     *  the device (not on Amazon Fire tablets, for example), and it isn't
     *  Android Go edition - its Play services has no Home APIs
     *  ("Home.Permissions.API is not available on this device"); Go devices
     *  are the low-RAM ones. (docs/SUPPORTED.md says this for users.) */
    @PluginMethod
    fun available(call: PluginCall) {
        val am = context.getSystemService(ActivityManager::class.java)
        val play = try {
            context.packageManager.getPackageInfo("com.google.android.gms", 0)
            true
        } catch (_: Exception) {
            false
        }
        call.resolve(JSObject().put("available", play && am?.isLowRamDevice != true))
    }

    /** {granted, state}: the user let the app see a home already. state: "granted",
     *  "not_granted" (Google's own answer: never given, or taken back) or "unavailable"
     *  (Google couldn't say). An error or a timeout rejects - never "not_granted". */
    @PluginMethod
    fun state(call: PluginCall) {
        scope.launch {
            try {
                val s = withTimeout(10_000) { home().hasPermissions().first { it != PermissionsState.PERMISSIONS_STATE_UNINITIALIZED } }
                val state = when (s) {
                    PermissionsState.GRANTED -> "granted"
                    PermissionsState.NOT_GRANTED -> "not_granted"
                    else -> "unavailable"
                }
                call.resolve(JSObject().put("granted", s == PermissionsState.GRANTED).put("state", state))
            } catch (e: Throwable) { fail(call, e) }
        }
    }

    /** Google's own screens: the account, then the home to share. {granted}
     *  {again: true}: shown even when a home is shared already (to share another). */
    @PluginMethod
    fun setUp(call: PluginCall) {
        val again = call.getBoolean("again") ?: false
        scope.launch {
            try {
                val r = home().requestPermissions(forceLaunch = again)
                call.resolve(JSObject().put("granted", r.status == PermissionsResultStatus.SUCCESS).put("problem", r.errorMessage ?: ""))
            } catch (e: Throwable) { fail(call, e) }
        }
    }

    /** The homes the user let the app see: {homes: [{id, name}]} (the account may have several). */
    @PluginMethod
    fun homes(call: PluginCall) {
        scope.launch {
            try {
                val set = withTimeout(20_000) { home().structures().first { it.isNotEmpty() } }
                val list = JSArray()
                for (s in set) list.put(JSObject().put("id", s.id.id).put("name", s.name))
                call.resolve(JSObject().put("homes", list))
            } catch (e: Throwable) { fail(call, e) }
        }
    }

    /** Puts devices in one of the home's rooms (Google's own room list): {home, room: its id,
     *  devices: their ids} -> {moved}. Ids it doesn't know are left out. */
    @PluginMethod
    fun moveToRoom(call: PluginCall) {
        val want = call.getString("home")
        val roomId = call.getString("room")
        val ids = call.getArray("devices")?.toList<String>().orEmpty().toSet()
        if (roomId == null || ids.isEmpty()) return call.reject("room and devices wanted")
        scope.launch {
            try {
                val all = withTimeout(20_000) { home().structures().first { it.isNotEmpty() } }
                val s = all.firstOrNull { it.id.id == want } ?: all.first()
                val room = withTimeout(20_000) { s.rooms().first { it.isNotEmpty() } }.firstOrNull { it.id.id == roomId }
                    ?: return@launch call.reject("no room $roomId")
                val devs = withTimeout(20_000) { s.devices().first { it.isNotEmpty() } }.filter { it.id.id in ids }
                if (devs.isNotEmpty()) s.moveDevicesToRoom(room, devs)
                call.resolve(JSObject().put("moved", devs.size))
            } catch (e: Throwable) { fail(call, e) }
        }
    }

    /** The home: {structure, rooms, devices} (GoogleHome) - {home}: which one (its id; not
     *  given or not shared any more: the first). Only that home's rooms and devices. */
    @PluginMethod
    fun read(call: PluginCall) {
        val want = call.getString("home")
        scope.launch {
            try {
                val all = withTimeout(20_000) { home().structures().first { it.isNotEmpty() } }
                val structure = all.firstOrNull { it.id.id == want } ?: all.first()
                this@GoogleHomePlugin.structure = structure
                val rooms = JSArray()
                // (the lists' first updates can come before Google has sent the home: wait a little for
                // non-empty ones - a home really without rooms or devices only waits longer)
                val roomSet = withTimeoutOrNull(10_000) { structure.rooms().first { it.isNotEmpty() } }.orEmpty()
                for (r in roomSet) rooms.put(JSObject().put("id", r.id.id).put("name", r.name))
                roomsSeen = roomsOf(roomSet)
                val list = JSArray()
                devices.clear()
                val deviceSet = withTimeoutOrNull(10_000) { structure.devices().first { it.isNotEmpty() } }.orEmpty()
                for (d in deviceSet) {
                    devices[d.id.id] = d
                    list.put(deviceJson(d, d.types().first()))
                }
                devicesSeen = devicesOf(deviceSet)
                call.resolve(
                    JSObject()
                        .put("structure", JSObject().put("id", structure.id.id).put("name", structure.name))
                        .put("rooms", rooms)
                        .put("devices", list),
                )
            } catch (e: Throwable) { fail(call, e) }
        }
    }

    /** Each device's changes, as "change" events with the whole device (after read). */
    @PluginMethod
    fun watch(call: PluginCall) {
        watching.forEach { it.cancel() }
        watching = devices.values.map { d ->
            scope.launch {
                try {
                    d.types().collect { types -> notifyListeners("change", deviceJson(d, types)) }
                } catch (_: Throwable) {}
            }
        } + listOf(
            // the home's shape: rooms or devices added, removed, renamed or moved -> "home" (the page
            // reads it again). The first lists can be Google's cached ones, so this also catches up.
            scope.launch {
                try {
                    val structure = structure ?: return@launch
                    structure.devices().collect { set ->
                        if (devicesOf(set) != devicesSeen) notifyListeners("home", JSObject())
                    }
                } catch (_: Throwable) {}
            },
            scope.launch {
                try {
                    val structure = structure ?: return@launch
                    structure.rooms().collect { set ->
                        if (roomsOf(set) != roomsSeen) notifyListeners("home", JSObject())
                    }
                } catch (_: Throwable) {}
            },
        )
        call.resolve()
    }

    private fun roomsOf(rooms: Set<Room>): Set<String> = rooms.map { "${it.id.id}|${it.name}" }.toSet()
    private fun devicesOf(devices: Set<HomeDevice>): Set<String> = devices.map { "${it.id.id}|${it.name}|${it.roomId?.id}" }.toSet()

    @PluginMethod
    fun stop(call: PluginCall) {
        watching.forEach { it.cancel() }
        watching = emptyList()
        call.resolve()
    }

    /** {on, text}: a robot vacuum's room queue runs - the app keeps going in the
     *  background meanwhile, its notification says so (QueueService); off: stops.
     *  The first time: Android asks whether Room Tiles may show notifications
     *  (13+; said no: the queue still runs, only the notification doesn't show). */
    @PluginMethod
    fun queueRunning(call: PluginCall) {
        val on = call.getBoolean("on") ?: false
        try {
            if (on && android.os.Build.VERSION.SDK_INT >= 33) {
                val perm = android.Manifest.permission.POST_NOTIFICATIONS
                val prefs = context.getSharedPreferences("room_tiles", Context.MODE_PRIVATE)
                if (context.checkSelfPermission(perm) != android.content.pm.PackageManager.PERMISSION_GRANTED && !prefs.getBoolean("asked_notifications", false)) {
                    prefs.edit().putBoolean("asked_notifications", true).apply()
                    activity?.let { androidx.core.app.ActivityCompat.requestPermissions(it, arrayOf(perm), 7041) }
                }
            }
            QueueService.set(context, on, call.getString("text"))
            call.resolve()
        } catch (e: Throwable) { fail(call, e) }
    }

    /** {device, cmd: GoogleCommand} */
    @PluginMethod
    fun command(call: PluginCall) {
        val d = devices[call.getString("device") ?: ""] ?: return call.reject("no such device")
        val cmd = call.getObject("cmd") ?: return call.reject("no command")
        scope.launch {
            try {
                val traits = d.types().first().flatMap { it.traits() }
                when (cmd.getString("trait")) {
                    "onOff" -> traits.filterIsInstance<OnOff>().first().let { if (cmd.getBoolean("on")) it.on() else it.off() }
                    "level" -> traits.filterIsInstance<LevelControl>().first().moveToLevelWithOnOff(
                        level = cmd.getInt("level").coerceIn(1, 254).toUByte(),
                        transitionTime = null,
                        optionsMask = LevelControlTrait.OptionsBitmap(),
                        optionsOverride = LevelControlTrait.OptionsBitmap(),
                    )
                    "color" -> traits.filterIsInstance<ColorControl>().first().let { c ->
                        if (cmd.has("mireds")) c.moveToColorTemperature(
                            colorTemperatureMireds = cmd.getInt("mireds").toUShort(),
                            transitionTime = 0u,
                            optionsMask = ColorControlTrait.OptionsBitmap(),
                            optionsOverride = ColorControlTrait.OptionsBitmap(),
                        ) else c.moveToHueAndSaturation(
                            hue = cmd.getInt("hue").coerceIn(0, 254).toUByte(),
                            saturation = cmd.getInt("saturation").coerceIn(0, 254).toUByte(),
                            transitionTime = 0u,
                            optionsMask = ColorControlTrait.OptionsBitmap(),
                            optionsOverride = ColorControlTrait.OptionsBitmap(),
                        )
                    }
                    "fan" -> traits.filterIsInstance<FanControl>().first().update { setPercentSetting(cmd.getInt("percent").coerceIn(0, 100).toUByte()) }
                    "covering" -> traits.filterIsInstance<WindowCovering>().first().goToLiftPercentage(cmd.getInt("lift100ths").coerceIn(0, 10000).toUShort())
                    "lock" -> traits.filterIsInstance<DoorLock>().first().let { l ->
                        // (a lock that wants its PIN: sent with the unlock, never kept)
                        val pin = cmd.getString("pin")
                        if (cmd.getBoolean("locked")) l.lockDoor()
                        else if (pin != null) l.unlockDoor { pinCode = pin.toByteArray() }
                        else l.unlockDoor()
                    }
                    "thermostat" -> traits.filterIsInstance<Thermostat>().first().update {
                        cmd.getString("mode")?.let { m -> systemModes[m]?.let { setSystemMode(it) } }
                        if (cmd.has("heat")) setOccupiedHeatingSetpoint(cmd.getInt("heat").toShort())
                        if (cmd.has("cool")) setOccupiedCoolingSetpoint(cmd.getInt("cool").toShort())
                    }
                    "scene" -> traits.filterIsInstance<Scene>().first().activateScene()
                    "vacuum" -> vacuumCommand(traits, cmd)
                    else -> return@launch call.reject("unknown command")
                }
                call.resolve()
            } catch (e: Throwable) {
                // (which command: trait + action, never its values - a lock's pin)
                fail(call, e, secret = cmd.has("pin"), what = listOfNotNull(cmd.getString("trait"), cmd.getString("action")).joinToString(" "))
            }
        }
    }

    /** A robot vacuum's command (google-home.ts GoogleCommand "vacuum"): {action: "areas" + areas
     *  (ids) | "run" / "clean" + mode | "pause" | "resume" | "home"}. A refusal the vacuum
     *  answers with (an area it won't take, a mode it can't change to now) throws. */
    private suspend fun vacuumCommand(traits: List<Trait>, cmd: JSObject) {
        when (cmd.getString("action")) {
            "areas" -> {
                val ids = cmd.getJSONArray("areas").let { a -> List(a.length()) { a.getLong(it).toUInt() } }
                val r = traits.filterIsInstance<ServiceArea>().first().selectAreas(ids)
                if (r.status != ServiceAreaTrait.SelectAreasStatus.Success) throw IllegalStateException("areas refused: ${r.status} ${r.statusText}")
            }
            "run" -> traits.filterIsInstance<RvcRunMode>().first().changeToMode(cmd.getInt("mode").toUByte()).let { r ->
                if (r.status.toInt() != 0) throw IllegalStateException("run mode refused: ${r.status} ${r.statusText}")
            }
            "clean" -> traits.filterIsInstance<RvcCleanMode>().first().changeToMode(cmd.getInt("mode").toUByte()).let { r ->
                if (r.status.toInt() != 0) throw IllegalStateException("clean mode refused: ${r.status} ${r.statusText}")
            }
            "pause" -> opCheck(traits.filterIsInstance<RvcOperationalState>().first().pause().commandResponseState.errorStateId.toInt(), "pause")
            "resume" -> opCheck(traits.filterIsInstance<RvcOperationalState>().first().resume().commandResponseState.errorStateId.toInt(), "resume")
            "home" -> opCheck(traits.filterIsInstance<RvcOperationalState>().first().goHome().commandResponseState.errorStateId.toInt(), "home")
            else -> throw IllegalArgumentException("unknown vacuum action")
        }
    }

    private fun opCheck(error: Int, what: String) {
        if (error != 0) throw IllegalStateException("$what refused: error $error")
    }

    /** The names the page knows (google-home.ts DOMAIN); another type: its own name, for diagnosis. */
    private val typeNames: Map<Any, String> = mapOf(
        OnOffLightDevice to "OnOffLight",
        DimmableLightDevice to "DimmableLight",
        ColorTemperatureLightDevice to "ColorTemperatureLight",
        ExtendedColorLightDevice to "ExtendedColorLight",
        OnOffPluginUnitDevice to "OnOffPlugInUnit",
        DimmablePlugInUnitDevice to "DimmablePlugInUnit",
        OnOffLightSwitchDevice to "OnOffLightSwitch",
        FanDevice to "Fan",
        WindowCoveringDevice to "WindowCovering",
        DoorLockDevice to "DoorLock",
        ThermostatDevice to "Thermostat",
        LaundryWasherDevice to "LaundryWasher",
        LaundryDryerDevice to "LaundryDryer",
        DishwasherDevice to "Dishwasher",
        GoogleSceneDevice to "Scene",
        RoboticVacuumCleanerDevice to "RoboticVacuumCleaner",
        ContactSensorDevice to "ContactSensor",
        GoogleDoorDevice to "Door",
        GoogleWindowDevice to "Window",
        GoogleGenericSensorDevice to "GenericSensor",
    )

    private val systemModes = mapOf(
        "off" to ThermostatTrait.SystemModeEnum.Off,
        "heat" to ThermostatTrait.SystemModeEnum.Heat,
        "cool" to ThermostatTrait.SystemModeEnum.Cool,
        "auto" to ThermostatTrait.SystemModeEnum.Auto,
    )

    /** A device as GoogleDevice JSON: its primary type's name and the traits Room Tiles reads. */
    private fun deviceJson(d: HomeDevice, types: Set<DeviceType>): JSObject {
        val primary = types.firstOrNull { it.metadata.isPrimaryType } ?: types.firstOrNull()
        val traits: List<Trait> = types.flatMap { it.traits() }
        val t = JSObject()
        traits.filterIsInstance<OnOff>().firstOrNull()?.onOff?.let { t.put("onOff", JSObject().put("on", it)) }
        traits.filterIsInstance<LevelControl>().firstOrNull()?.currentLevel?.let { t.put("level", JSObject().put("level", it.toInt())) }
        // a door / window sensor: Matter's contact (true = touching = closed), or Google's door (open %)
        traits.filterIsInstance<BooleanState>().firstOrNull()?.stateValue?.let { t.put("contact", JSObject().put("open", !it)) }
        traits.filterIsInstance<OpenClose>().firstOrNull()?.openPercent?.let { t.put("contact", JSObject().put("open", it.toDouble() > 0.0)) }
        traits.filterIsInstance<ColorControl>().firstOrNull()?.let { c ->
            val o = JSObject()
            // (the mode's name: hue/saturation, x/y or temperature - by its words, whatever the enum calls it)
            val mode = c.colorMode?.toString()?.lowercase() ?: ""
            o.put("mode", if (mode.contains("temperature")) "ct" else "hs")
            c.colorTemperatureMireds?.let { o.put("mireds", it.toInt()) }
            c.colorTempPhysicalMinMireds?.let { o.put("minMireds", it.toInt()) }
            c.colorTempPhysicalMaxMireds?.let { o.put("maxMireds", it.toInt()) }
            c.currentHue?.let { o.put("hue", it.toInt()) }
            c.currentSaturation?.let { o.put("saturation", it.toInt()) }
            t.put("color", o)
        }
        traits.filterIsInstance<FanControl>().firstOrNull()?.let { f ->
            val o = JSObject().put("percent", (f.percentSetting ?: f.percentCurrent)?.toInt() ?: 0)
            f.speedMax?.let { o.put("speeds", it.toInt()) }
            t.put("fan", o)
        }
        traits.filterIsInstance<WindowCovering>().firstOrNull()?.let { w ->
            // (a cover from another cloud - e.g. an HA cover group through HA Cloud - may come
            // without its position, but still takes open / close / go to a position)
            val lift = w.currentPositionLiftPercent100ths?.toInt() ?: w.currentPositionLiftPercentage?.let { it.toInt() * 100 }
            t.put("covering", JSObject().apply { if (lift != null) put("lift100ths", lift) })
        }
        traits.filterIsInstance<DoorLock>().firstOrNull()?.let { l ->
            val s = when (l.lockState) {
                DoorLockTrait.DlLockState.Locked -> "locked"
                DoorLockTrait.DlLockState.Unlocked, DoorLockTrait.DlLockState.Unlatched -> "unlocked"
                null -> "unknown"
                else -> "jammed"
            }
            t.put("lock", JSObject().put("state", s).apply {
                // (a lock that wants its PIN with remote unlocks - Matter RequirePINforRemoteOperation)
                l.requirePinforRemoteOperation?.let { put("pin", it) }
            })
        }
        traits.filterIsInstance<Thermostat>().firstOrNull()?.let { th ->
            val o = JSObject().put("mode", th.systemMode?.toString()?.lowercase()?.let { m -> systemModes.keys.firstOrNull { m.contains(it) } } ?: "off")
            th.localTemperature?.let { o.put("current", it.toInt()) }
            th.occupiedHeatingSetpoint?.let { o.put("heat", it.toInt()) }
            th.occupiedCoolingSetpoint?.let { o.put("cool", it.toInt()) }
            t.put("thermostat", o)
        }
        traits.filterIsInstance<OperationalState>().firstOrNull()?.let { op ->
            // (a washer's / dryer's / dishwasher's cycle: Matter's state, its phases, the time left)
            val o = JSObject().put(
                "state",
                when (op.operationalState) {
                    OperationalStateTrait.OperationalStateEnum.Stopped -> "stopped"
                    OperationalStateTrait.OperationalStateEnum.Running -> "running"
                    OperationalStateTrait.OperationalStateEnum.Paused -> "paused"
                    OperationalStateTrait.OperationalStateEnum.Error -> "error"
                    // (none sent, or one Google doesn't name - a maker's own: the page reads the cycle)
                    null -> "none"
                    else -> "other"
                },
            )
            android.util.Log.i("RoomTilesGoogle", "${d.name}: operational state ${op.operationalState}, phases ${op.phaseList}, phase ${op.currentPhase}, countdown ${op.countdownTime}, error ${op.operationalError?.errorStateId}, on ${traits.filterIsInstance<OnOff>().firstOrNull()?.onOff}")
            op.phaseList?.let { o.put("phases", JSArray(it)) }
            op.currentPhase?.let { o.put("phase", it.toInt()) }
            op.countdownTime?.let { o.put("countdown", it.toLong()) }
            op.operationalError?.let { e ->
                if (e.errorStateId.toInt() != 0) o.put("error", e.errorStateLabel.getOrNull() ?: e.errorStateDetails.getOrNull() ?: "${e.errorStateId.toInt()}")
            }
            traits.filterIsInstance<ExtendedOperationalState>().firstOrNull()?.let { x ->
                x.currentPhaseCountdownTimeSeconds?.let { o.put("phaseLeft", it.toLong()) }
                x.operationCompletionTimestamp?.let { o.put("doneAt", it) }
            }
            t.put("operational", o)
        }
        traits.filterIsInstance<RvcOperationalState>().firstOrNull()?.let { op ->
            val v = JSObject()
            op.operationalState?.let { v.put("state", it.toInt()) }
            op.operationalError?.let { e -> v.put("error", e.errorStateId.toInt()) }
            op.acceptedCommandList?.let { v.put("accepts", JSArray(it.map { c -> c.toLong() })) }
            val modes = { list: List<Pair<Int, Pair<String, List<Int>>>> ->
                JSArray(list.map { (m, lt) -> JSObject().put("mode", m).put("label", lt.first).put("tags", JSArray(lt.second)) })
            }
            traits.filterIsInstance<RvcRunMode>().firstOrNull()?.let { r ->
                r.currentMode?.let { v.put("run", it.toInt()) }
                r.supportedModes?.let { l -> v.put("runModes", modes(l.map { it.mode.toInt() to (it.label to it.modeTags.map { t -> t.value.toInt() }) })) }
            }
            traits.filterIsInstance<RvcCleanMode>().firstOrNull()?.let { r ->
                r.currentMode?.let { v.put("clean", it.toInt()) }
                r.supportedModes?.let { l -> v.put("cleanModes", modes(l.map { it.mode.toInt() to (it.label to it.modeTags.map { t -> t.value.toInt() }) })) }
            }
            traits.filterIsInstance<ServiceArea>().firstOrNull()?.let { a ->
                a.supportedAreas?.let { l ->
                    v.put("areas", JSArray(l.map { x ->
                        val o = JSObject().put("id", x.areaId.toLong()).put("name", x.areaInfo.locationInfo?.locationName ?: "")
                        x.mapId?.let { o.put("map", it.toLong()) }
                        o
                    }))
                }
                a.supportedMaps?.let { l -> v.put("maps", JSArray(l.map { m -> JSObject().put("id", m.mapId.toLong()).put("name", m.name) })) }
                a.selectedAreas?.let { l -> v.put("selected", JSArray(l.map { it.toLong() })) }
                a.currentArea?.let { v.put("current", it.toLong()) }
            }
            traits.filterIsInstance<PowerSource>().firstOrNull()?.batPercentRemaining?.let { v.put("battery", it.toInt() / 2) }
            t.put("vacuum", v)
        }
        val online = d.sourceConnectivity.connectivityState != ConnectivityState.OFFLINE
        return JSObject()
            .put("id", d.id.id)
            .put("name", d.name)
            .put("roomId", d.roomId?.id)
            .also { o -> traits.filterIsInstance<BasicInformation>().firstOrNull()?.vendorName?.let { if (it.isNotBlank()) o.put("manufacturer", it) } }
            .put("type", primary?.let { p -> typeNames[p.factory] ?: p.factory.toString() } ?: "")
            .put("online", online)
            .put("traits", t)
    }

    override fun handleOnDestroy() {
        scope.cancel()
        super.handleOnDestroy()
    }
}
