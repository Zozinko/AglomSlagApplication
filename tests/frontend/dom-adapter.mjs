import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {inflateRawSync} from 'node:zlib';

function node(value) {
  const match=/^\{([^}]+)\}(.*)$/.exec(value.tag);
  const children=value.children.map(node);
  const result={localName:match?.[2]||value.tag,namespaceURI:match?.[1]||'',children,
    get textContent(){return value.text+children.map((child,i)=>child.textContent+(value.children[i].tail||'')).join('');},
    getAttribute(name){return value.attributes?.[name]??null;},
    getAttributeNS(namespace,name){return value.attributes?.[`{${namespace}}${name}`]??null;},
    getElementsByTagNameNS(namespace,name){return children.flatMap(child=>[...((namespace==='*'||namespace===child.namespaceURI)&&(name==='*'||name===child.localName)?[child]:[]),...child.getElementsByTagNameNS(namespace,name)]);}
  };
  return result;
}
export function installXmlAdapter() {
  globalThis.DOMParser=class {
    parseFromString(text) {
      const root=node(JSON.parse(execFileSync(process.env.PYTHON||'python3',[fileURLToPath(new URL('./xml-dom.py',import.meta.url))],{input:text,encoding:'utf8',maxBuffer:32*1024*1024})));
      return {documentElement:root,getElementsByTagNameNS(ns,name){return [...((ns==='*'||ns===root.namespaceURI)&&(name==='*'||name===root.localName)?[root]:[]),...root.getElementsByTagNameNS(ns,name)];},querySelector(name){return root.localName===name?root:root.getElementsByTagNameNS('*',name)[0]??null;}};
    }
  };
  // Node 22 lacks deflate-raw DecompressionStream. Native browser smoke runs
  // separately; the mapping/parsing test exercises the same ZIP reader here.
  globalThis.DecompressionStream=class extends TransformStream {
    constructor(format){if(format!=='deflate-raw')throw new Error('Unexpected compression');const chunks=[];super({transform(chunk){chunks.push(chunk);},flush(controller){controller.enqueue(inflateRawSync(Buffer.concat(chunks)));}});}
  };
}
