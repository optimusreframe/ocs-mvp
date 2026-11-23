/** Synchronous preloader's child. Only an explicitly owned local fixture copy is allowed. */
import pg from 'pg';import {dedicatedFamilyDatabasePlan} from './family-dedicated-test-database.js';
let db;
try{
 const plan=dedicatedFamilyDatabasePlan({environment:process.env,filename:process.env.OCS_API_TEST_COPY_FILENAME});if(!plan)throw Error('Missing dedicated fixture plan');
 db=new pg.Client({connectionString:process.env.ADMIN_DATABASE_URL});await db.connect();await db.query('CREATE DATABASE "'+plan.databaseName+'" TEMPLATE "'+plan.templateName+'"');
}catch{process.stderr.write('Dedicated synthetic database copy failed.\n');process.exitCode=1;}finally{await db?.end();}
