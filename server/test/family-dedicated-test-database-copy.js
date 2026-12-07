/** Synchronous preloader's child. Only an explicitly owned local fixture copy is allowed. */
import pg from 'pg';import {dedicatedFamilyDatabasePlan} from './family-dedicated-test-database.js';
let db;
try{
 const plan=dedicatedFamilyDatabasePlan({environment:process.env,filename:process.env.OCS_API_TEST_COPY_FILENAME});if(!plan)throw Error('Missing dedicated fixture plan');
 db=new pg.Client({connectionString:process.env.ADMIN_DATABASE_URL});await db.connect();const action=process.env.OCS_API_TEST_COPY_ACTION;
 if(action==='drop'){
   // The validated plan names only this worker's clone, derived from its suite base and registered filename.
   await db.query('DROP DATABASE "'+plan.databaseName+'" WITH (FORCE)');
 } else if(action==='create') await db.query('CREATE DATABASE "'+plan.databaseName+'" TEMPLATE "'+plan.templateName+'" STRATEGY FILE_COPY');
 else throw Error('Invalid dedicated fixture action');
}catch{process.stderr.write('Dedicated synthetic database operation failed.\n');process.exitCode=1;}finally{await db?.end();}
