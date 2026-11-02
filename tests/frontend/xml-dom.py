"""Node-only DOMParser adapter oracle. Production uses native DOMParser.

Return an ElementTree as a neutral JSON tree; JavaScript supplies the small DOM
surface consumed by readWorkbook. This deliberately does not implement XLSX logic.
"""
import json
import sys
import xml.etree.ElementTree as ET

def tree(element):
    return {"tag": element.tag, "attributes": element.attrib,
            "text": element.text or "", "tail": element.tail or "",
            "children": [tree(child) for child in element]}

try:
    print(json.dumps(tree(ET.fromstring(sys.stdin.read())), ensure_ascii=False))
except ET.ParseError:
    print(json.dumps({"tag": "parsererror", "attributes": {}, "text": "XML parse error", "children": []}))
