import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {logServerError} from './server-log';

export type ManagedService={id:string;category:string;name:string;description:string;image:string;price:string;active:boolean};
export type ManagedFeature={id:string;eyebrow:string;title:string;description:string;cta:string;image:string;active:boolean};
export type HomeContent={brand:string;hero:{kicker:string;title:string;emphasis:string;subtitle:string};featured:ManagedFeature[];services:ManagedService[]};

export const defaultHomeContent:HomeContent={
  brand:'Allvia',
  hero:{kicker:'MOSTLY BOOKED NEAR YOU',title:'Popular services,',emphasis:'on repeat.',subtitle:'Premium care for your home, beauty and everyday journeys.'},
  featured:[
    {id:'salon-at-home',eyebrow:'SALON AT HOME',title:'Get additional 25% off on your first booking',description:'Salon-quality beauty and grooming at your doorstep',cta:'Book now',image:'/services/optimized/salon-at-home.jpg',active:true},
    {id:'home-cleaning',eyebrow:'HOME CLEANING',title:'A cleaner home, a lighter day',description:'Deep cleaning by verified professionals',cta:'Book now',image:'/services/optimized/home-cleaning.jpg',active:true},
    {id:'driver-hire',eyebrow:'DRIVER HIRE',title:'Your day, in good hands',description:'A verified driver by the hour, day or trip',cta:'Book now',image:'/services/optimized/driver-hire-rajasthani.jpg',active:true},
    {id:'painting',eyebrow:'PAINTING & WATERPROOFING',title:'Fresh walls. Lasting finish.',description:'Reliable painting and waterproofing experts',cta:'Book now',image:'/services/optimized/painting.jpg',active:true},
  ],
  services:[
    {id:'womens-salon',category:'Beauty & salon',name:"Women's salon",description:'Beauty at home',image:'/services/optimized/womens-salon-premium.png',price:'From Rs 499',active:true},
    {id:'mens-salon',category:'Beauty & salon',name:"Men's salon",description:'Grooming at home',image:'/services/optimized/mens-salon-premium.png',price:'From Rs 299',active:true},
    {id:'home-cleaning',category:'Home services',name:'Home cleaning',description:'Deep clean & tidy',image:'/services/optimized/home-cleaning.jpg',price:'From Rs 399',active:true},
    {id:'ac-repair',category:'Appliances',name:'AC repair',description:'Service & installation',image:'/services/optimized/appliance-care.jpg',price:'From Rs 249',active:true},
    {id:'refrigerator',category:'Appliances',name:'Refrigerator',description:'Cooling & repair',image:'/services/optimized/appliance-care.jpg',price:'From Rs 299',active:true},
    {id:'microwave',category:'Appliances',name:'Microwave',description:'Kitchen appliance care',image:'/services/optimized/appliance-care.jpg',price:'From Rs 199',active:true},
    {id:'washing-machine',category:'Appliances',name:'Washing machine',description:'Repair & maintenance',image:'/services/optimized/appliance-care.jpg',price:'From Rs 249',active:true},
    {id:'geyser',category:'Appliances',name:'Geyser',description:'Heating & installation',image:'/services/optimized/appliance-care.jpg',price:'From Rs 299',active:true},
    {id:'water-purifier',category:'Appliances',name:'Water purifier',description:'RO service & filters',image:'/services/optimized/appliance-care.jpg',price:'From Rs 199',active:true},
    {id:'kitchen-chimney',category:'Appliances',name:'Kitchen chimney',description:'Clean & repair',image:'/services/optimized/appliance-care.jpg',price:'From Rs 349',active:true},
    {id:'painting',category:'Home services',name:'Painting & waterproofing',description:'Fresh walls, lasting finish',image:'/services/optimized/painting.jpg',price:'From Rs 699',active:true},
    {id:'hire-driver',category:'Driver services',name:'Hire a driver',description:'Hourly or full day',image:'/services/optimized/driver-hire-rajasthani.jpg',price:'From Rs 699',active:true},
    {id:'car-pooling',category:'Driver services',name:'Car pooling',description:'Share rides, split fares',image:'/services/optimized/car-pooling-jaipur.png',price:'From Rs 99',active:true},
  ],
};

const contentFile=path.resolve(process.cwd(),'data/home-content.json');
let contentClient:MongoClient|undefined;
let mongoUnavailableUntil=0;

async function contentCollection(){
  const mongoUri=process.env.MONGODB_URI;
  if(!mongoUri||Date.now()<mongoUnavailableUntil)return undefined;
  if(!contentClient)contentClient=new MongoClient(mongoUri,{serverSelectionTimeoutMS:3000,connectTimeoutMS:3000});
  try{await contentClient.connect();return contentClient.db().collection<HomeContent & {_id:string;updatedAt?:Date}>('site_content')}catch{mongoUnavailableUntil=Date.now()+60000;return undefined}
}

function mergeContent(value:Partial<HomeContent>|undefined):HomeContent{
  const services=Array.isArray(value?.services)&&value?.services.length?[...value.services]:[...defaultHomeContent.services];
  if(!services.some(service=>service.id==='car-pooling'))services.push(defaultHomeContent.services.find(service=>service.id==='car-pooling')!);
  const brand=typeof value?.brand==='string'?value.brand.replaceAll('My App','Allvia').replaceAll('MY APP','ALLVIA'):defaultHomeContent.brand;
  return {
    ...defaultHomeContent,
    ...value,
    brand,
    hero:{...defaultHomeContent.hero,...(value?.hero||{})},
    featured:Array.isArray(value?.featured)&&value?.featured.length?value.featured:defaultHomeContent.featured,
    services,
  };
}

export async function readHomeContent():Promise<HomeContent>{
  try{
    const collection=await contentCollection();
    const stored=collection?await collection.findOne({_id:'home'}):null;
    if(stored)return mergeContent(stored);
  }catch(error){logServerError('Mongo content read fallback',error)}
  try{return mergeContent(JSON.parse(await readFile(contentFile,'utf8')))}catch{return defaultHomeContent}
}

export async function writeHomeContent(value:Partial<HomeContent>):Promise<HomeContent>{
  const content=mergeContent(value);
  try{
    const collection=await contentCollection();
    if(collection){await collection.updateOne({_id:'home'},{$set:{...content,updatedAt:new Date()}},{upsert:true});return content}
  }catch(error){logServerError('Mongo content write fallback',error)}
  await mkdir(path.dirname(contentFile),{recursive:true});
  await writeFile(contentFile,JSON.stringify(content,null,2),'utf8');
  return content;
}
