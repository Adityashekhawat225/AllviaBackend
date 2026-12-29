import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {logServerError} from './server-log';

export type CatalogRow={category:string;service:string;types:string[];plans:string;bookings:string;price:string;status:'Active'|'Inactive'};

export const defaultCatalog:CatalogRow[]=[
  {category:'Appliances',service:'Washing machine',types:['Repair','Service','Check-up'],plans:'04 plans',bookings:'0',price:'From Rs 249',status:'Active'},
  {category:'Appliances',service:'AC repair',types:['Repair','Installation','AMC'],plans:'05 plans',bookings:'0',price:'From Rs 249',status:'Active'},
  {category:'Appliances',service:'Refrigerator',types:['Repair','Service','Check-up'],plans:'03 plans',bookings:'0',price:'From Rs 299',status:'Active'},
  {category:'Home services',service:'Home cleaning',types:['1 BHK','2 BHK','Full home'],plans:'06 plans',bookings:'0',price:'From Rs 399',status:'Active'},
  {category:'Beauty & salon',service:"Women's salon",types:['Hair','Make-up','Spa'],plans:'08 plans',bookings:'0',price:'From Rs 499',status:'Active'},
  {category:'Driver services',service:'Personal driver',types:['Hourly','Full day','Outstation'],plans:'04 plans',bookings:'0',price:'From Rs 699',status:'Inactive'},
];

const catalogFile=path.resolve(process.cwd(),'data/catalog.json');
let catalogClient:MongoClient|undefined;
let mongoUnavailableUntil=0;

async function catalogCollection(){
  const mongoUri=process.env.MONGODB_URI;
  if(!mongoUri||Date.now()<mongoUnavailableUntil)return undefined;
  if(!catalogClient)catalogClient=new MongoClient(mongoUri,{serverSelectionTimeoutMS:3000,connectTimeoutMS:3000});
  try{await catalogClient.connect();return catalogClient.db().collection<CatalogRow & {_id:string}>('catalog')}catch{mongoUnavailableUntil=Date.now()+60000;return undefined}
}

export async function readCatalog():Promise<CatalogRow[]>{
  try{
    const collection=await catalogCollection();
    if(collection){const rows=await collection.find({_id:{$ne:'__meta'}}).sort({service:1}).toArray();if(rows.length)return rows.map(({_id,...row})=>row)}
  }catch(error){logServerError('Mongo catalog read fallback',error)}
  try{const rows=JSON.parse(await readFile(catalogFile,'utf8'));return Array.isArray(rows)&&rows.length?rows:defaultCatalog}catch{return defaultCatalog}
}

export async function saveCatalog(rows:CatalogRow[]):Promise<CatalogRow[]>{
  try{
    const collection=await catalogCollection();
    if(collection){await collection.deleteMany({});if(rows.length)await collection.insertMany(rows.map(row=>({...row,_id:row.service.toLowerCase().replace(/[^a-z0-9]+/g,'-')})));return rows}
  }catch(error){logServerError('Mongo catalog write fallback',error)}
  await mkdir(path.dirname(catalogFile),{recursive:true});
  await writeFile(catalogFile,JSON.stringify(rows,null,2),'utf8');
  return rows;
}
