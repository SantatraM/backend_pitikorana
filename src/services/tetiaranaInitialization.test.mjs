import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import net from 'node:net';
import tls from 'node:tls';
import { readFile } from 'node:fs/promises';
import { createDurableInitialization } from './tetiaranaInitialization.js';
import { fault } from './tetiarana.policy.js';

mock.method(net.Socket.prototype, 'connect', () => { throw Error('NETWORK_FORBIDDEN'); });
mock.method(tls, 'connect', () => { throw Error('NETWORK_FORBIDDEN'); });
mock.method(globalThis, 'fetch', async () => { throw Error('NETWORK_FORBIDDEN'); });
const uuid = n => `20000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const admin = { compte: { id: uuid(1), role: 'ADMIN' } };
const command = { empreinte: 'a'.repeat(64), absences_confirmees: [uuid(10)], sauvegarde_reference: 'copie-fictive-privee' };
const input = n => ({ operation_id: uuid(n), pin: '654321' });
const resume = { pin: '654321', confirmation: 'REPRENDRE_TETIARANA', sauvegarde_verifiee: true };
const close = { pin: '654321', confirmation: 'CLOTURER_TETIARANA', abandon_confirme: true };
function deferred() { let resolve; const promise = new Promise(r => { resolve=r; }); return { promise, resolve }; }

// Transaction fixture with a committed view distinct from uncommitted drafts.
// It models the protocol, not PostgreSQL's actual lock implementation.
function fixture() {
  let storage = { intentions: new Map(), results: new Map(), mutations: [] }, active = false, uncertain;
  const als = new AsyncLocalStorage(), data = () => als.getStore() ?? storage;
  const controls = { mode: null, afterClaim: null, workGate: null, persistFailure: false, stale: false };
  let pinCalls=0, calls=0;
  const r = {
    async transaction(fn, business=false, coordinated=false) {
      if (coordinated && active) throw fault('EXECUTION_OCCUPEE','Verrou occupé');
      if (coordinated) active=true;
      const draft=structuredClone(storage); let result, committed=false, lost=false;
      try {
        result=await als.run(draft,fn);
        if (business && controls.mode==='beforeCommit') { controls.mode=null; throw Error('COMMIT_NOT_SENT'); }
        if (business && controls.mode==='uncertain') {
          controls.mode=null; uncertain=draft; throw Error('COMMIT_OUTCOME_UNKNOWN');
        }
        if (coordinated || business) storage=draft;
        committed=true;
        if (business && controls.mode==='afterCommit') { controls.mode=null; lost=true; }
      } finally { if (coordinated && !uncertain) active=false; }
      if (lost) throw Error('HTTP_OR_COMMIT_RESPONSE_LOST');
      if (committed && coordinated && !business && controls.afterClaim && result?.etat==='EN_COURS') {
        const hook=controls.afterClaim; controls.afterClaim=null; await hook();
      }
      return result;
    },
    operation: async id => structuredClone(data().results.get(id) ?? null),
    initializationIntent: async id => structuredClone(data().intentions.get(id) ?? null),
    initializationOperation: async (actor,id) => { const row=data().results.get(id); return row?.acteur_id===actor ? {operation_id:id,resultat:row.resultat} : null; },
    pendingInitializationIntent: async () => [...data().intentions.values()].find(i=>!i.cloturee_at&&i.etat!=='TERMINEE'),
    async insertInitializationIntent(operation_id,acteur_id,empreinte,commande) {
      if (controls.persistFailure) throw Error('PERSISTENCE_FAILED');
      assert.ok(!data().intentions.has(operation_id));
      const row={operation_id,acteur_id,empreinte,commande:structuredClone(commande),version_commande:2,etat:'EN_ATTENTE',generation:0,created_at:'2026-11-30T10:00:00.000Z'};
      data().intentions.set(operation_id,row); return structuredClone(row);
    },
    async changeInitializationIntent(previous,change) {
      const row=data().intentions.get(previous.operation_id);
      if (!row || row.generation!==previous.generation) throw fault('EXECUTION_CADUQUE','Génération caduque');
      Object.assign(row,{etat:change.etat,generation:row.generation+1,resultat_id:change.resultat_id??null,code_echec:change.code_echec??null,...(change.cloturer?{cloturee_at:'2026-11-30T10:01:00Z'}:{})});
      return structuredClone(row);
    },
    async finish(id,acteur_id,action,empreinte,resultat) { assert.ok(!data().results.has(id)); data().results.set(id,{acteur_id,action,empreinte,resultat}); },
  };
  const factory=()=>createDurableInitialization({repository:r,
    verifyPin:async({pin})=>{pinCalls++;if(pin!=='654321')throw Object.assign(Error('Refus fictif'),{code:'SEC_PIN_DENIED'});return true;},
    validateCommand:(c,v)=>{assert.equal(v,2);assert.deepEqual(Object.keys(c).sort(),['absences_confirmees','empreinte','sauvegarde_reference']);return structuredClone(c);},
    work:async(ctx)=>{calls++;assert.ok(storage.intentions.has(ctx.operationId),'intention committed before mutation');if(controls.workGate)await controls.workGate.promise;if(controls.stale)throw fault('SIMULATION_PERIMEE','Simulation périmée');data().mutations.push(ctx.operationId);return {compteurs:{elements_traites:1,personnes_creees:1,associations_creees:1,filiations_creees:0,filiations_reutilisees:0,elements_exclus:0,echecs:0},operations:[],exclus:[]};},
  });
  return {r,controls,factory,get state(){return storage},get calls(){return calls},get pinCalls(){return pinCalls},resolve(commit){if(commit)storage=uncertain;uncertain=undefined;active=false;}};
}

test('intention commitée avant mutation, sans PIN, commande privée jamais dans les réponses',async()=>{
 const f=fixture(), service=f.factory(),result=await service.start(admin,input(10),command);
 assert.equal(f.calls,1);assert.equal(f.state.results.size,1);
 assert.ok(!JSON.stringify([...f.state.intentions.values()]).includes('654321'));
 const recovered=await service.get(admin,result.operation_id);assert.equal(recovered.etat,'TERMINEE');assert.deepEqual(recovered.resultat,result);assert.ok(!JSON.stringify(recovered).includes(command.sauvegarde_reference));
});
test('échec de persistance ou interruption avant enregistrement : aucune mutation',async()=>{
 const f=fixture();f.controls.persistFailure=true;
 await assert.rejects(f.factory().start(admin,input(11),command),/PERSISTENCE/);assert.equal(f.calls,0);assert.equal(f.state.intentions.size,0);
});
test('contenu différent avec le même identifiant refusé, résultat terminé idempotent',async()=>{
 const f=fixture(),s=f.factory(),result=await s.start(admin,input(12),command);
 assert.deepEqual(await s.start(admin,input(12),command),result);assert.equal(f.calls,1);
 await assert.rejects(s.start(admin,input(12),{...command,sauvegarde_reference:'autre'}),e=>e.code==='TETIARANA_IDEMPOTENCE');
});
test('arrêt après enregistrement avant réservation : intention EN_ATTENTE récupérable après redémarrage',async()=>{
 const f=fixture(), original=f.r.changeInitializationIntent;
 f.r.changeInitializationIntent=async()=>{throw Error('PROCESS_STOPPED_BEFORE_CLAIM')};
 await assert.rejects(f.factory().start(admin,input(13),command),/PROCESS_STOPPED/);assert.equal(f.calls,0);
 f.r.changeInitializationIntent=original;const restarted=f.factory();const found=await restarted.get(admin,uuid(13));assert.equal(found.etat,'EN_ATTENTE');assert.equal(found.actions.reprendre,true);
 await restarted.resume(admin,uuid(13),resume);assert.equal(f.state.mutations.length,1);
});
test('rollback avant COMMIT : pas de résultat fictif, état ECHOUEE prouvé et nouvelle initialisation bloquée',async()=>{
 const f=fixture(),s=f.factory();f.controls.mode='beforeCommit';
 await assert.rejects(s.start(admin,input(14),command),/COMMIT_NOT_SENT/);assert.equal(f.state.mutations.length,0);assert.equal(f.state.results.size,0);
 assert.equal((await s.get(admin,uuid(14))).etat,'ECHOUEE');
 await assert.rejects(s.start(admin,input(15),command),e=>e.code==='TETIARANA_INITIALISATION_BLOQUEE');
 const done=await s.resume(admin,uuid(14),resume);assert.equal(done.operation_id,uuid(14));assert.equal(f.state.mutations.length,1);
});
test('COMMIT réussi, réponse perdue : récupération du résultat sans double exécution',async()=>{
 const f=fixture();f.controls.mode='afterCommit';const result=await f.factory().start(admin,input(16),command);
 const restarted=f.factory();assert.deepEqual((await restarted.get(admin,uuid(16))).resultat,result);
 assert.deepEqual(await restarted.resume(admin,uuid(16),resume),result);assert.equal(f.calls,1);
});
for(const commit of [true,false])test(`COMMIT incertain encore actif : aucune conclusion de rollback ; résolution commit=${commit}`,async()=>{
 const f=fixture(),s=f.factory();f.controls.mode='uncertain';
 await assert.rejects(s.start(admin,input(20),command),e=>e.code==='TETIARANA_RESULTAT_NON_CONFIRME');
 const uncertain=await s.reconcile(admin,uuid(20));assert.equal(uncertain.etat,'NON_CONFIRME');assert.equal(uncertain.actions.reprendre,false);
 await assert.rejects(s.start(admin,input(21),command),e=>e.code==='TETIARANA_INITIALISATION_BLOQUEE');
 f.resolve(commit);const restored=await f.factory().reconcile(admin,uuid(20));assert.equal(restored.etat,commit?'TERMINEE':'INTERROMPUE');
 if(!commit)await s.resume(admin,uuid(20),resume);
 assert.equal(f.state.mutations.length,1);assert.equal(f.state.results.size,1);
});
test('ancien exécutant retardé : réconciliation puis nouvelle génération, ancien jeton sans effet',async()=>{
 const f=fixture(),gate=deferred(),claimed=deferred();f.controls.afterClaim=async()=>{claimed.resolve();await gate.promise};
 const first=f.factory().start(admin,input(30),command);await claimed.promise;
 const second=f.factory();assert.equal((await second.reconcile(admin,uuid(30))).etat,'INTERROMPUE');
 const result=await second.resume(admin,uuid(30),resume);gate.resolve();assert.deepEqual(await first,result);assert.equal(f.calls,1);assert.equal(f.state.mutations.length,1);
});
test('transaction active : reprise concurrente et clôture refusées, aucune expiration temporelle ne la vole',async()=>{
 const f=fixture(),gate=deferred();f.controls.workGate=gate;const s=f.factory(),running=s.start(admin,input(31),command);
 while(!f.calls)await new Promise(r=>setImmediate(r));
 assert.equal((await s.reconcile(admin,uuid(31))).etat,'NON_CONFIRME');
 await assert.rejects(s.resume(admin,uuid(31),resume),e=>e.code==='TETIARANA_EXECUTION_OCCUPEE');
 await assert.rejects(s.close(admin,uuid(31),close),e=>e.code==='TETIARANA_EXECUTION_OCCUPEE');gate.resolve();await running;assert.equal(f.state.mutations.length,1);
});
test('deux réservations concurrentes / deux reprises : un seul résultat et une seule mutation',async()=>{
 const f=fixture();f.controls.mode='beforeCommit';await assert.rejects(f.factory().start(admin,input(32),command));
 const attempts=await Promise.allSettled([f.factory().resume(admin,uuid(32),resume),f.factory().resume(admin,uuid(32),resume)]);
 assert.ok(attempts.some(x=>x.status==='fulfilled'));assert.equal(f.state.mutations.length,1);assert.equal(f.state.results.size,1);
});
test('simulation obsolète : rollback, reprise non proposée, clôture explicite puis nouvelle simulation',async()=>{
 const f=fixture(),s=f.factory();f.controls.stale=true;
 await assert.rejects(s.start(admin,input(33),command),e=>e.code==='TETIARANA_SIMULATION_PERIMEE');
 const found=await s.get(admin,uuid(33));assert.equal(found.etat,'ECHOUEE');assert.equal(found.actions.reprendre,false);assert.equal(found.actions.cloturer,true);
 const closed=await s.close(admin,uuid(33),close);assert.equal(closed.cloturee,true);assert.equal(f.state.mutations.length,0);
 f.controls.stale=false;await s.start(admin,input(34),{...command,empreinte:'b'.repeat(64)});assert.equal(f.state.mutations.length,1);
});
test('permissions courantes, acteur strict, PIN et confirmations revérifiés après reconnexion',async()=>{
 const f=fixture(),s=f.factory();f.controls.mode='beforeCommit';await assert.rejects(s.start(admin,input(40),command));
 for(const role of [undefined,'MEMBRE','BUREAU_ZANAKA_AMPIELEZANA']){
  const auth=role?{compte:{id:admin.compte.id,role}}:null;
  await assert.rejects(s.get(auth,uuid(40)));await assert.rejects(s.resume(auth,uuid(40),resume));await assert.rejects(s.close(auth,uuid(40),close));
 }
 const other={compte:{id:uuid(2),role:'PASTEUR'}};assert.equal((await s.get(other,uuid(40))).etat,'NON_CONFIRME');await assert.rejects(s.resume(other,uuid(40),resume),e=>e.status===404);
 await assert.rejects(s.resume(admin,uuid(40),{...resume,pin:undefined}),e=>e.code==='SEC_PIN_DENIED');await assert.rejects(s.resume(admin,uuid(40),{...resume,confirmation:''}));
 const past={compte:{id:admin.compte.id,role:'PASTEUR'}};await s.resume(past,uuid(40),resume);assert.equal(f.state.mutations.length,1);
});
test('migration 35 structure seule, slot unique, FK, RLS sans politique browser et whitelist de commande',async()=>{
 const sql=await readFile(new URL('../../database/35_tetiarana_initialisation_durable.sql',import.meta.url),'utf8');
 for(const marker of ['CREATE TABLE tetiarana_intention_initialisation','CREATE UNIQUE INDEX','REFERENCES tetiarana_operation','ENABLE ROW LEVEL SECURITY','REVOKE ALL','generation','version_commande'])assert.ok(sql.includes(marker));
 assert.doesNotMatch(sql.replace(/--.*$/gm,''),/INSERT\s+INTO|CREATE POLICY|GRANT\s/i);
});

test('deux initialisations différentes simultanées : réservation globale unique',async()=>{
 const f=fixture();const results=await Promise.allSettled([f.factory().start(admin,input(60),command),f.factory().start(admin,input(61),command)]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(f.state.mutations.length,1);
});

test('résultats antérieurs sans intention : récupération et reprise restent sans nouvelle exécution',async()=>{
 const f=fixture(),result={operation_id:uuid(80),compteurs:{personnes_creees:1}};
 await f.r.transaction(()=>f.r.finish(uuid(80),admin.compte.id,'INITIALISATION','a'.repeat(64),result),true,true);
 const s=f.factory();assert.deepEqual((await s.reconcile(admin,uuid(80))).resultat,result);assert.deepEqual(await s.resume(admin,uuid(80),resume),result);assert.deepEqual((await s.close(admin,uuid(80),close)).resultat,result);assert.equal(f.calls,0);
});

test('GEN-DEC-026 intention v1 historique : lecture et clôture possibles, reprise interdite sans réécriture',async()=>{const f=fixture();f.controls.afterClaim=async()=>{throw Error('PAUSE_BEFORE_WORK')};await assert.rejects(f.factory().start(admin,input(390),command),/PAUSE_BEFORE_WORK/);f.state.intentions.get(uuid(390)).version_commande=1;await f.factory().reconcile(admin,uuid(390));const row=await f.factory().get(admin,uuid(390));assert.equal(row.actions.reprendre,false);assert.equal(row.actions.cloturer,true);await assert.rejects(f.factory().resume(admin,uuid(390),resume),{code:'TETIARANA_VERSION'});assert.equal(f.calls,0);await f.factory().close(admin,uuid(390),close);assert(f.state.intentions.get(uuid(390)).cloturee_at);assert.equal(f.state.intentions.get(uuid(390)).version_commande,1)});
