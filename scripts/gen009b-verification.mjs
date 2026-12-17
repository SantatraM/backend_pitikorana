import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {Client} from 'pg';
import dotenv from 'dotenv';
import {postgresPoolConfig} from '../src/runtime/node/postgresPoolConfig.js';
const base=path.resolve('output/gen009b');await fs.mkdir(base,{recursive:true});
const result={debut:new Date().toISOString(),phase:'GEN-009B-POSTMIGRATION',checks:[],readOnly:true,writes:0};
const sha=v=>createHash('sha256').update(typeof v==='string'?v:JSON.stringify(v)).digest('hex');
const check=(name,pass,detail)=>{result.checks.push({name,pass,...(detail===undefined?{}:{detail})});return pass};
let client;
try{
 const env=dotenv.parse(await fs.readFile('.env'));
 const reference=JSON.parse((await fs.readFile('E:/FJKM FALIMANJAKA/travail/vaovao/VAO-TEST-005Q/configuration-test.json','utf8')).replace(/^\uFEFF/,''));
 const oldEnv=dotenv.parse(await fs.readFile(reference.envFile));
 const fingerprint=e=>{const db=new URL(e.DATABASE_URL),storage=new URL(e.SUPABASE_URL);return sha({project:storage.hostname.match(/^([^.]+)\.supabase\.co$/)?.[1],host:db.hostname,database:db.pathname,port:db.port||'5432'})};
 if(reference.environnement!=='SUPABASE_TEST_EXCLUSIF'||fingerprint(env)!==reference.referenceTest.empreinteConfiguration||fingerprint(oldEnv)!==fingerprint(env))throw Object.assign(Error(),{code:'TARGET_NOT_CONFIRMED'});
 const config=postgresPoolConfig(env);
 if(config.ssl.rejectUnauthorized!==true)throw Object.assign(Error(),{code:'TLS_NOT_STRICT'});
 const fp=sha({host:config.host,user:config.user,database:config.database,port:String(config.port)});
 if(fp!==reference.referenceTest.connexionSha)throw Object.assign(Error(),{code:'RUNTIME_TARGET_MISMATCH'});
 result.target={environnement:'SUPABASE_TEST_EXCLUSIF',reference:'VAO-TEST-005Q validée, utilisée par GEN-005D-R4',configurationSha:fingerprint(env),connexionSha:fp,caIdentique:env.DATABASE_CA_FILE?sha(await fs.readFile(env.DATABASE_CA_FILE,'utf8'))===sha(await fs.readFile(reference.caFile,'utf8')):null};
 client=new Client({...config,connectionTimeoutMillis:12000,query_timeout:30000,application_name:'GEN-009B-READONLY'});await client.connect();
 if(client.connection.stream.authorized!==true)throw Object.assign(Error(),{code:'TLS_UNAUTHORIZED'});
 await client.query('BEGIN READ ONLY');await client.query("SET LOCAL statement_timeout='25s'");
 const identity=(await client.query("SELECT current_database() AS base,current_user AS utilisateur")).rows[0];
 if(sha(identity)!==reference.referenceTest.identiteServeurSha)throw Object.assign(Error(),{code:'SERVER_IDENTITY_MISMATCH'});
 check('CIBLE_TEST_ET_TLS',true);result.runtime=(await client.query("SELECT current_user AS role,r.rolsuper,r.rolbypassrls,current_setting('transaction_read_only') AS read_only FROM pg_roles r WHERE r.rolname=current_user")).rows[0];
 const sql=await fs.readFile('database/43_tetiarana_confidentialite_corrections.sql','utf8');result.sql43_sha256=sha(sql);
 const tables=[...sql.matchAll(/CREATE TABLE (tetiarana_\w+) \(/g)].map(x=>x[1]);
 const tableRows=(await client.query("SELECT c.relname,c.relrowsecurity,pg_get_userbyid(c.relowner) AS owner,has_table_privilege(current_user,c.oid,'SELECT') AS runtime_select,has_table_privilege(current_user,c.oid,'INSERT') AS runtime_insert,has_table_privilege(current_user,c.oid,'UPDATE') AS runtime_update,has_table_privilege('anon',c.oid,'SELECT') AS anon_select,has_table_privilege('authenticated',c.oid,'SELECT') AS browser_select FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname",[tables])).rows;
 result.tables=tableRows;check('SIX_TABLES',tableRows.length===6&&tables.every(t=>tableRows.some(r=>r.relname===t)));
 check('RLS_ACTIVE_BROWSER_READ_REFUSE',tableRows.every(r=>r.relrowsecurity&&!r.anon_select&&!r.browser_select));check('RUNTIME_TABLES_READ_WRITE',tableRows.every(r=>r.runtime_select&&r.runtime_insert&&r.runtime_update));
 result.columns=(await client.query("SELECT table_name,column_name,data_type,is_nullable,column_default,is_identity FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1::text[]) ORDER BY table_name,ordinal_position",[tables])).rows;
 result.constraints=(await client.query("SELECT c.relname,k.conname,k.contype,k.convalidated,pg_get_constraintdef(k.oid) AS definition FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname,k.conname",[tables])).rows;
 check('CONTRAINTES_PK_FK_CHECK',result.constraints.filter(r=>r.contype==='p').length===6&&result.constraints.filter(r=>r.contype==='f').length===10&&result.constraints.filter(r=>r.contype==='c').length===9&&result.constraints.every(r=>r.convalidated));
 result.indexes=(await client.query("SELECT c.relname AS table_name,ic.relname AS name,i.indisvalid,i.indisready,pg_get_indexdef(i.indexrelid) AS definition FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname,ic.relname",[tables])).rows;
 const wantedIndexes=[...sql.matchAll(/CREATE INDEX (\w+)/g)].map(m=>m[1]);check('INDEXES',wantedIndexes.every(name=>result.indexes.some(i=>i.name===name&&i.indisvalid&&i.indisready))&&result.indexes.length===wantedIndexes.length+6);
 result.triggers=(await client.query("SELECT t.tgname,t.tgenabled,pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname=ANY($1::text[]) ORDER BY t.tgname",[['tetiarana_hierarchie_protegee','tetiarana_evenement_immuable','tetiarana_piece_immuable','tetiarana_confidentialite_immuable']])).rows;
 check('QUATRE_TRIGGERS_ACTIFS',result.triggers.length===4&&result.triggers.every(t=>t.tgenabled==='O'));
 result.functions=[];
 for(const m of sql.matchAll(/CREATE(?: OR REPLACE)? FUNCTION (\w+)\([^;]*? AS (\$\w*\$)(.*?)\2;/gs)){
  const signature=m[1]+(m[1]==='tetiarana_person_visible'?'(uuid,boolean)':'()');
  const f=(await client.query("SELECT p.oid,p.prosecdef,p.proconfig,p.prosrc,pg_get_userbyid(p.proowner) AS owner,p.proacl,has_function_privilege(current_user,p.oid,'EXECUTE') AS runtime_execute,has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,has_function_privilege('authenticated',p.oid,'EXECUTE') AS browser_execute FROM pg_proc p WHERE p.oid=to_regprocedure($1)",['public.'+signature])).rows[0];
  const expected=sha(m[3].replace(/\r\n/g,'\n'));result.functions.push({signature,...f,prosrc:undefined,expectedSha:expected,rawSha:f?sha(f.prosrc):null,normalizedSha:f?sha(f.prosrc.replace(/\r\n/g,'\n')):null});
 }
 check('TROIS_CORPS_SQL43',result.functions.length===3&&result.functions.every(f=>f.normalizedSha===f.expectedSha));
 check('FONCTIONS_INVOKER_PROTEGEES',result.functions.every(f=>f.oid&&!f.prosecdef&&f.runtime_execute&&!f.anon_execute&&!f.browser_execute&&f.proconfig?.some(s=>s.replace(/\s/g,'')==='search_path=public,pg_temp')));
 result.versionConstraints=(await client.query("SELECT conname,pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='public.tetiarana_intention_initialisation'::regclass AND conname LIKE '%version_commande%' ")).rows;
 check('VERSIONS_INTENTIONS_1_ET_2',result.versionConstraints.some(r=>/1.*2/s.test(r.definition)));
 result.versions=(await client.query('SELECT version_commande,etat,count(*)::integer AS nombre FROM tetiarana_intention_initialisation GROUP BY 1,2 ORDER BY 1,2')).rows;
 result.integrity=(await client.query(`SELECT
 (SELECT count(*)::integer FROM personne) AS personnes,
 (SELECT count(*)::integer FROM element) AS elements,
 (SELECT count(*)::integer FROM relation_personne) AS relations,
 (SELECT count(*)::integer FROM tetiarana_association) AS associations,
 (SELECT count(*)::integer FROM tetiarana_relation_generee) AS paires_historiques,
 (SELECT count(*)::integer FROM tetiarana_justification) AS justifications,
 (SELECT count(*)::integer FROM tetiarana_association a LEFT JOIN personne p ON p.id=a.personne_id LEFT JOIN element e ON e.id=a.element_id WHERE p.id IS NULL OR e.id IS NULL) AS associations_orphelines,
 (SELECT count(*)::integer FROM relation_personne WHERE id_personne_source=id_personne_cible) AS auto_relations,
 (SELECT md5(coalesce(string_agg(concat_ws('|',r.id,r.id_personne_source,r.id_personne_cible,r.id_type_relation,r.origine),E'\n' ORDER BY r.id),'')) FROM relation_personne r) AS empreinte_relations,
 (SELECT md5(coalesce(string_agg(to_jsonb(a)::text,E'\n' ORDER BY a.element_id),'')) FROM tetiarana_association a) AS empreinte_associations`)).rows[0];
 check('INTEGRITE_ASSOCIATIONS_ET_AUTO_RELATIONS',result.integrity.associations_orphelines===0&&result.integrity.auto_relations===0);
 result.allRights=(await client.query("SELECT c.relname,role.rolname,has_table_privilege(role.oid,c.oid,'SELECT') AS read,has_table_privilege(role.oid,c.oid,'INSERT') AS insert,has_table_privilege(role.oid,c.oid,'UPDATE') AS update,has_table_privilege(role.oid,c.oid,'DELETE') AS delete FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN pg_roles role WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND role.rolname IN ('anon','authenticated',current_user) ORDER BY c.relname,role.rolname",[tables])).rows;
 result.policies=(await client.query("SELECT tablename,policyname,roles,cmd FROM pg_policies WHERE schemaname='public' AND tablename=ANY($1::text[])",[tables])).rows;
 result.missingTable=(await client.query("SELECT to_regclass('public.tetiarana_confidentialite_historique')::text AS relation")).rows[0];
 const realHierarchy=(await client.query("SELECT prosrc FROM pg_proc WHERE oid='public.tetiarana_proteger_hierarchie()'::regprocedure")).rows[0]?.prosrc;
 if(realHierarchy)await fs.writeFile(path.join(base,'hierarchie-corps-reel.sql.txt'),realHierarchy);
 await client.query('COMMIT');
 const verifier=await fs.readFile('docs/modules/tetiarana-gen009r-verifications.sql','utf8');
 const vr=await client.query(verifier);result.verificateur={executed:true,selectResults:vr.filter(x=>x.command==='SELECT').length,corps:vr.at(-2)?.rows??[]};
 const diag=await fs.readFile('docs/modules/tetiarana-relations-diagnostic.sql','utf8'),dr=await client.query(diag),selects=dr.filter(r=>r.command==='SELECT');
 result.diagnostic={executed:true,relations:selects[0].rows.length,empreinte:sha(selects[0].rows),groupes:{},correctionsAcceptees:selects[1].rows.length};for(const row of selects[0].rows){const key=[row.origine,row.provenance,row.appui_manuel_externe?'APPUI_MANUEL':'SANS_APPUI_MANUEL'].join(':');result.diagnostic.groupes[key]=(result.diagnostic.groupes[key]??0)+1}
 result.restAnonymous=[];
 for(const table of tables){try{const response=await fetch(new URL('/rest/v1/'+table+'?select=*&limit=0',env.SUPABASE_URL),{headers:{apikey:env.SUPABASE_ANON_KEY,Authorization:'Bearer '+env.SUPABASE_ANON_KEY},signal:AbortSignal.timeout(10000)});const body=await response.json();result.restAnonymous.push({table,status:response.status,code:body?.code??null,noRows:!Array.isArray(body)||body.length===0})}catch(e){result.restAnonymous.push({table,error:e.name})}}
 await client.query('BEGIN READ ONLY');const after=(await client.query("SELECT (SELECT md5(coalesce(string_agg(concat_ws('|',r.id,r.id_personne_source,r.id_personne_cible,r.id_type_relation,r.origine),E'\\n' ORDER BY r.id),'')) FROM relation_personne r) AS empreinte_relations,(SELECT md5(coalesce(string_agg(to_jsonb(a)::text,E'\\n' ORDER BY a.element_id),'')) FROM tetiarana_association a) AS empreinte_associations")).rows[0];await client.query('COMMIT');result.after=after;check('DONNEES_STABLES_PENDANT_CONTROLE',after.empreinte_relations===result.integrity.empreinte_relations&&after.empreinte_associations===result.integrity.empreinte_associations);
 const baseline=JSON.parse(await fs.readFile('output/gen009-ab/postmigration.json','utf8'));
 check('EMPREINTES_HISTORIQUES_GEN009A',result.integrity.empreinte_relations===baseline.integrity.empreinte_relations&&result.integrity.empreinte_associations===baseline.integrity.empreinte_associations);
 const expectedConstraints=[...baseline.constraints.map(r=>[r.conname,r.definition]),
 ['tetiarana_confidentialite_historique_pkey','PRIMARY KEY (id)'],
 ['tetiarana_confidentialite_historique_personne_id_fkey','FOREIGN KEY (personne_id) REFERENCES personne(id) ON DELETE RESTRICT'],
 ['tetiarana_confidentialite_historique_acteur_id_fkey','FOREIGN KEY (acteur_id) REFERENCES compte_membre(id) ON DELETE RESTRICT']];
 check('DEFINITIONS_25_CONTRAINTES',result.constraints.length===25&&expectedConstraints.every(([name,definition])=>result.constraints.some(r=>r.conname===name&&r.definition===definition&&r.convalidated)));
 const expectedIndexes=[...baseline.indexes.map(r=>[r.name,r.definition]),
 ['tetiarana_confidentialite_historique_pkey','CREATE UNIQUE INDEX tetiarana_confidentialite_historique_pkey ON public.tetiarana_confidentialite_historique USING btree (id)'],
 ['tetiarana_confidentialite_historique_personne','CREATE INDEX tetiarana_confidentialite_historique_personne ON public.tetiarana_confidentialite_historique USING btree (personne_id, id)'],
 ['tetiarana_correction_evenement_dossier','CREATE INDEX tetiarana_correction_evenement_dossier ON public.tetiarana_correction_evenement USING btree (correction_id, id)'],
 ['tetiarana_correction_piece_dossier','CREATE INDEX tetiarana_correction_piece_dossier ON public.tetiarana_correction_piece USING btree (correction_id, created_at, id)']];
 check('DEFINITIONS_11_INDEX',result.indexes.length===11&&expectedIndexes.every(([name,definition])=>result.indexes.some(r=>r.name===name&&r.definition===definition&&r.indisvalid&&r.indisready)));
 const expectedTriggers=baseline.triggers.map(r=>[r.tgname,r.tgname==='tetiarana_evenement_immuable'?r.definition.replace('BEFORE DELETE ON','BEFORE DELETE OR UPDATE ON'):r.definition]);
 expectedTriggers.push(['tetiarana_confidentialite_immuable','CREATE TRIGGER tetiarana_confidentialite_immuable BEFORE DELETE OR UPDATE ON public.tetiarana_confidentialite_historique FOR EACH ROW EXECUTE FUNCTION tetiarana_document_immuable()']);
 check('DEFINITIONS_4_TRIGGERS',result.triggers.length===4&&expectedTriggers.every(([name,definition])=>result.triggers.some(r=>r.tgname===name&&r.definition===definition&&r.tgenabled==='O')));
 check('LU_AT_CONSERVEE',result.columns.some(c=>c.table_name==='tetiarana_correction_evenement'&&c.column_name==='lu_at'&&c.data_type==='timestamp with time zone'));
 check('AUCUN_DROIT_BROWSER_OU_POLITIQUE',result.policies.length===0&&result.allRights.filter(r=>['anon','authenticated'].includes(r.rolname)).every(r=>!r.read&&!r.insert&&!r.update&&!r.delete));
 const normalizedChecks=vr.filter(x=>x.command==='SELECT').flatMap(x=>x.rows).filter(r=>Object.hasOwn(r,'corps_attendu'));
 check('VERIFICATEUR_CONSOLIDE_CORPS',normalizedChecks.length===3&&normalizedChecks.every(r=>r.corps_attendu));
 result.verificateur.fichier='docs/modules/tetiarana-gen009r-verifications.sql';
 result.verificateur.resultats=vr.filter(x=>x.command==='SELECT').map(x=>x.rows);
 result.postmigrationPass=result.checks.every(c=>c.pass);if(!result.postmigrationPass)process.exitCode=2;result.gen009b=result.postmigrationPass?'PRECONDITIONS_REUSSIES':'BLOQUE_NON_EXECUTE';
}catch(e){result.error={code:/^[A-Z0-9_]+$/.test(e.code??'')?e.code:'LOCAL_OR_TRANSPORT',name:e.name};result.postmigrationPass=false;result.gen009b='BLOQUE_NON_EXECUTE';process.exitCode=1;try{await client?.query('ROLLBACK')}catch{}}
finally{try{await client?.end()}catch{}result.fin=new Date().toISOString();await fs.writeFile(path.join(base,'postmigration.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({targetConfirmed:result.checks.some(c=>c.name==='CIBLE_TEST_ET_TLS'&&c.pass),checks:result.checks,error:result.error,postmigrationPass:result.postmigrationPass,output:'output/gen009b/postmigration.json'}))}
