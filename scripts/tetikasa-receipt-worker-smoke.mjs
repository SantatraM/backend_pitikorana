// Offline compatibility check: isolated PDF renderer, no app configuration or database.
import {build} from 'esbuild';
import {Miniflare} from 'miniflare';
import {builtinModules} from 'node:module';
import {fileURLToPath} from 'node:url';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
process.env.CLOUDFLARE_DEV_REGISTRY_PATH=await mkdtemp(join(tmpdir(),'tet-pdf-registry-'));
const root=fileURLToPath(new URL('../',import.meta.url)),builtins=new Set(builtinModules.map(n=>n.replace(/^node:/,'')));
const result=await build({stdin:{contents:"import {generateReceiptPdf} from './src/services/tetikasaReceiptPdf.js';import {receiptDemoSnapshots} from './src/services/tetikasaReceiptPdf.fixtures.js';export default{async fetch(){return new Response(await generateReceiptPdf(receiptDemoSnapshots[0][1],{demo:true}),{headers:{'content-type':'application/pdf'}})}}",resolveDir:root,sourcefile:'local-pdf-worker.js'},bundle:true,format:'esm',platform:'neutral',mainFields:['module','main'],conditions:['workerd','worker','browser'],write:false,plugins:[{name:'node-builtins',setup(b){b.onResolve({filter:/.*/},a=>builtins.has(a.path.replace(/^node:/,''))?{path:'node:'+a.path.replace(/^node:/,''),external:true}:null)}}]});
const mf=new Miniflare({workers:[{config:{name:'local-receipt-pdf',compatibilityDate:'2026-09-13',compatibilityFlags:['nodejs_compat'],manifest:{mainModule:'worker.mjs',modulesRoot:root,modules:{'worker.mjs':{type:'esm',contents:result.outputFiles[0].text}}}},dev:{outboundService:{type:'fetcher',handler:()=>new Response('Network forbidden',{status:403})}}}]});
try{const response=await mf.dispatchFetch('http://localhost/receipt'),bytes=Buffer.from(await response.arrayBuffer());console.log(JSON.stringify({status:response.status,mime:response.headers.get('content-type'),signature:bytes.subarray(0,5).toString(),length:bytes.length}));if(response.status!==200||bytes.subarray(0,5).toString()!=='%PDF-')throw Error(bytes.toString().slice(0,500));}finally{await mf.dispose()}
