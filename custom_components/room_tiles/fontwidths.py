"""Roboto Regular advance widths (1/1000 em), printable ASCII + a few extras,
from the panels' font (Roboto, Apache License 2.0). Used to check that a short
name fits a tile without needing the font file.

MIRRORED: frontend/src/core/short-name.ts ROBOTO_400 / DEFAULT_WIDTH - the
same table there (tests/test_board_vectors.py writes this one into
tests/vectors/boards.json and boards.test.ts checks the two match)."""

ROBOTO_400: dict[str, int] = {" ": 248,"!": 258,"\"": 320,"#": 616,"$": 562,"%": 732,"&": 622,"'": 175,"(": 342,")": 348,"*": 431,"+": 567,",": 197,"-": 276,".": 264,"/": 413,"0": 562,"1": 562,"2": 562,"3": 562,"4": 562,"5": 562,"6": 562,"7": 562,"8": 562,"9": 562,":": 242,";": 211,"<": 508,"=": 549,">": 523,"?": 473,"@": 898,"A": 652,"B": 623,"C": 651,"D": 656,"E": 568,"F": 553,"G": 681,"H": 713,"I": 272,"J": 552,"K": 627,"L": 539,"M": 873,"N": 713,"O": 688,"P": 631,"Q": 688,"R": 616,"S": 594,"T": 597,"U": 648,"V": 637,"W": 887,"X": 627,"Y": 601,"Z": 599,"[": 265,"\\": 411,"]": 265,"^": 418,"_": 451,"`": 309,"a": 544,"b": 562,"c": 523,"d": 564,"e": 530,"f": 348,"g": 562,"h": 551,"i": 243,"j": 239,"k": 507,"l": 243,"m": 877,"n": 552,"o": 570,"p": 562,"q": 568,"r": 339,"s": 516,"t": 327,"u": 551,"v": 484,"w": 751,"x": 496,"y": 473,"z": 496,"{": 338,"|": 244,"}": 338,"~": 680,"’": 200,"‘": 200,"é": 530,"è": 530,"à": 544,"ü": 551,"ö": 570,"ä": 544,"ñ": 552,"°": 374,"…": 669}
DEFAULT_WIDTH = 508
