import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {generateReceiptPdf,receiptDecimal,receiptPdfHandler} from './tetikasaReceiptPdf.js';
import {receiptDemoSnapshots} from './tetikasaReceiptPdf.fixtures.js';
const dir=await mkdtemp(join(tmpdir(),'tet-receipt-pdf-'));
const extract=async(bytes,name)=>{const file=join(dir,name+'.pdf');await writeFile(file,bytes);return{file,text:process.env.TET_PDF_PYTHON?execFileSync(process.env.TET_PDF_PYTHON,[fileURLToPath(new URL('../../tests/helpers/tetikasa_pdf_text.py',import.meta.url)),file],{encoding:'utf8'}):execFileSync(process.env.TET_PDFTOTEXT??'pdftotext',['-enc','UTF-8',file,'-'],{encoding:'utf8'})}};
for(const[name,snapshot]of receiptDemoSnapshots)test('PDF réel : '+name,async()=>{
 const before=JSON.stringify(snapshot),pdf=await generateReceiptPdf({...snapshot,pin:'PRIVATE_PIN',id_famille:'PRIVATE_FAMILY',preuve_privee:'PRIVATE_PROOF',url_privee:'PRIVATE_URL'},{demo:true});assert.equal(pdf.subarray(0,5).toString(),'%PDF-');const {file,text}=await extract(pdf,name);assert(text.includes(snapshot.reference));assert(text.includes('PITIK'));assert(text.includes('FJKM FALIMANJAKA'));assert(text.includes('EXEMPLE LOCAL'));assert(!text.includes('PRIVATE_'));assert(!text.includes('QR Code'));assert(!text.includes('Signature manuscrite'));assert.equal(JSON.stringify(snapshot),before);const info=execFileSync(process.env.TET_PDFINFO??'pdfinfo',[file],{encoding:'utf8'});assert(info.includes('595.28 x 841.89'));assert(/JavaScript:\s+no/.test(info));if(name!=='09-textes-longs'&&!snapshot.correction_de)assert(/Pages:\s+1\b/.test(info),info);
 if(snapshot.nature==='HAFA'){assert(text.includes('Valeur inconnue'));assert(text.includes('non quantifié'))}
 if(snapshot.projet===null)assert(text.includes('sans projet initial'));
 if(snapshot.annulation_rectificative){assert(text.includes('0 Ar'));assert(text.includes('aucun remboursement'));assert(text.includes('225 000 Ar'))}
 if(name==='09-textes-longs'){assert(/Pages:\s+[2-9]/.test(info));assert(text.includes('512,34567 Ar'));assert(text.includes('Évaluation précise'));assert(text.includes('0,125'))}
});
test('décimales : sans arrondi ni flottants, zéro distinct de valeur inconnue',()=>{assert.equal(receiptDecimal('9999999999999999.99','Ar'),'9 999 999 999 999 999,99 Ar');assert.equal(receiptDecimal('0.00','Ar'),'0 Ar');assert.match(receiptDecimal(null),/inconnue/);assert.throws(()=>receiptDecimal('1e3'));});
test('document historique : noms et référence conservés ; pas de mention TEST ni d’HTML exécuté',async()=>{const r={...receiptDemoSnapshots[0][1],contributeur:'Ancien nom <script>alert(1)</script>'},pdf=await generateReceiptPdf(r),{text}=await extract(pdf,'history');assert(text.includes('Ancien nom'));assert(!text.includes('EXEMPLE LOCAL'));assert(!text.includes('TEST'));assert(text.includes('<script>'));assert(!pdf.toString('latin1').includes('/JavaScript'));});
test('handler : contrôle d’accès avant génération, MIME et nom officiel ; aucune écriture',async()=>{
 let generated=0;const calls=[],res={set(headers){calls.push(headers);return this},send(bytes){calls.push(bytes);return this},status(status){this.statusCode=status;return this},json(value){this.body=value;return this}};
 const forbidden=receiptPdfHandler({getReceipt:async()=>{throw Object.assign(Error(),{status:404,code:'PART_NOT_FOUND'})},generatePdf:async()=>{generated++;return Buffer.from('') }});await forbidden({auth:{},params:{id:'private'}},res);assert.equal(res.statusCode,404);assert.equal(generated,0);
 await receiptPdfHandler({getReceipt:async()=>receiptDemoSnapshots[0][1],generatePdf:async()=>Buffer.from('%PDF-fixture')})({auth:{},params:{id:'allowed'}},res);assert.equal(calls[0]['Content-Type'],'application/pdf');assert(calls[0]['Content-Disposition'].includes('ROS-DEMO-001.pdf'));assert.equal(calls[0]['Cache-Control'],'no-store');
});
test('promesse seule et données financières incomplètes refusées',async()=>{await assert.rejects(generateReceiptPdf({reference:'TON-LOCAL',nature:'TONONA'}));await assert.rejects(generateReceiptPdf({...receiptDemoSnapshots[0][1],montant:null}));});
test('RECT non monétaire : quantité et ancienne valorisation distinctes des montants encaissés',async()=>{const source=receiptDemoSnapshots[1][1],snapshot={...source,reference:'RECT-MATERIEL-LOCAL',correction_de:source.reference,motif_rectification:'Quantité constatée corrigée',quantite:'18.125',valeur_non_monetaire:null,document:{...source.document,valeurs_precedentes:{reference:source.reference,quantite:'20.000',unite:'sacs',devise:'MGA',valeur_non_monetaire:'900000.00000'}}};const {text}=await extract(await generateReceiptPdf(snapshot),'rect-material');assert(text.includes('18,125 sacs'));assert(text.includes('20 sacs'));assert(text.includes('Valorisation précédente'));assert(text.includes('900 000 Ar'));assert(text.includes('Valeur inconnue'));assert(!text.includes('Montant validé'));});
