import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {generateReceiptPdf} from '../src/services/tetikasaReceiptPdf.js';
import {receiptDemoSnapshots} from '../src/services/tetikasaReceiptPdf.fixtures.js';
const dir=resolve('output/pdf/TET-UI-009');await mkdir(dir,{recursive:true});
for(const[name,snapshot]of receiptDemoSnapshots){const bytes=await generateReceiptPdf(snapshot,{demo:true});await writeFile(resolve(dir,name+'.pdf'),bytes);console.log(name,bytes.length)}
