import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {logServerError} from './server-log';

export type AnalyticsEvent={id:string;type:'page_view'|'service_click'|'search'|'booking_started'|'booking_success'|'view_all_services';visitorId:string;path:string;service?:string;createdAt:string};
const analyticsFile=path.resolve(process.cwd(),'data/analytics-events.json');
let analyticsClient:MongoClient|undefined;
let mongoUnavailableUntil=0;

async function analyticsCollection(){
  const mongoUri=process.env.MONGODB_URI;
  if(!mongoUri||Date.now()<mongoUnavailableUntil)return undefined;
  if(!analyticsClient)analyticsClient=new MongoClient(mongoUri,{serverSelectionTimeoutMS:3000,connectTimeoutMS:3000});
  try{await analyticsClient.connect();return analyticsClient.db().collection<AnalyticsEvent & {_id?:unknown}>('analytics_events')}catch{mongoUnavailableUntil=Date.now()+60000;return undefined}
}

async function readLocal():Promise<AnalyticsEvent[]>{try{const value=JSON.parse(await readFile(analyticsFile,'utf8'));return Array.isArray(value)?value:[]}catch{return []}}

export async function trackEvent(input:Partial<AnalyticsEvent>):Promise<AnalyticsEvent>{
  const event:AnalyticsEvent={id:`EV-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,type:(input.type||'page_view') as AnalyticsEvent['type'],visitorId:String(input.visitorId||'anonymous').slice(0,120),path:String(input.path||'/').slice(0,300),service:input.service?String(input.service).slice(0,160):undefined,createdAt:new Date().toISOString()};
  try{const collection=await analyticsCollection();if(collection){await collection.insertOne(event);return event}}catch(error){logServerError('Mongo analytics write fallback',error)}
  const events=await readLocal();events.push(event);await mkdir(path.dirname(analyticsFile),{recursive:true});await writeFile(analyticsFile,JSON.stringify(events.slice(-10000),null,2),'utf8');return event;
}

export async function readAnalytics():Promise<AnalyticsEvent[]>{
  try{const collection=await analyticsCollection();if(collection)return await collection.find({}).sort({createdAt:-1}).limit(10000).toArray() as AnalyticsEvent[]}catch(error){logServerError('Mongo analytics read fallback',error)}
  return readLocal();
}

export async function analyticsSnapshot(){
  const events=await readAnalytics();
  const pageViews=events.filter(event=>event.type==='page_view');
  const visitors=new Set(pageViews.map(event=>event.visitorId));
  const serviceClicks=new Map<string,number>();
  events.filter(event=>event.type==='service_click'&&event.service).forEach(event=>serviceClicks.set(event.service!, (serviceClicks.get(event.service!)||0)+1));
  const today=new Date().toISOString().slice(0,10);
  const dayKeys=Array.from({length:7},(_,index)=>{const date=new Date();date.setDate(date.getDate()-(6-index));return date.toISOString().slice(0,10)});
  const visitsTrend=dayKeys.map(day=>({day,count:pageViews.filter(event=>event.createdAt.slice(0,10)===day).length}));
  const eventCounts=events.reduce<Record<string,number>>((counts,event)=>{counts[event.type]=(counts[event.type]||0)+1;return counts},{});
  return {visits:{total:pageViews.length,unique:visitors.size,today:pageViews.filter(event=>event.createdAt.slice(0,10)===today).length},visitsTrend,serviceClicks:Array.from(serviceClicks.entries()).sort((a,b)=>b[1]-a[1]).map(([name,count])=>({name,count})),eventCounts,updatedAt:new Date().toISOString()};
}
