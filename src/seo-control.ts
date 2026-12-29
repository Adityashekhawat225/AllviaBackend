import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {readSeoStore,SeoStore} from './seo.js';
import {logServerError} from './server-log';

export type SeoRedirect={id:string;from:string;to:string;status:301|302;active:boolean;updatedAt:string};
export type SeoDiagnostic={id:string;type:'category'|'city'|'service'|'locality'|'service-locality';path:string;title:string;metaDescription:string;h1:string;canonical?:string;published:boolean;indexable:boolean;score:number;issues:string[]};
export type SeoControlState={id:'global';redirects:SeoRedirect[];updatedAt:string};
const controlFile=path.resolve(process.cwd(),'data/seo-control.json');
let controlClient:MongoClient|undefined;
let mongoUnavailableUntil=0;
async function controlCollection(){const uri=process.env.MONGODB_URI;if(!uri||Date.now()<mongoUnavailableUntil)return undefined;if(!controlClient)controlClient=new MongoClient(uri,{serverSelectionTimeoutMS:3000,connectTimeoutMS:3000,tls:true,tlsAllowInvalidCertificates:false});try{await controlClient.connect();return controlClient.db().collection<SeoControlState>('seo_control')}catch{mongoUnavailableUntil=Date.now()+60000;return undefined}}
export async function readSeoControl():Promise<SeoControlState>{try{const collection=await controlCollection();const stored=await collection?.findOne({id:'global'});if(stored)return stored}catch(error){logServerError('SEO control read fallback',error)}try{return JSON.parse(await readFile(controlFile,'utf8')) as SeoControlState}catch{return {id:'global',redirects:[],updatedAt:new Date(0).toISOString()}}}
export async function saveSeoControl(value:SeoControlState){try{const collection=await controlCollection();if(collection){await collection.replaceOne({id:'global'},value,{upsert:true});return value}}catch(error){logServerError('SEO control write fallback',error)}await mkdir(path.dirname(controlFile),{recursive:true});await writeFile(controlFile,JSON.stringify(value,null,2),'utf8');return value}

function scorePage(page:{title?:string;metaDescription?:string;h1?:string;canonical?:string;published?:boolean;indexable?:boolean;intro?:string;faqs?:unknown[];keywords?:{primary?:string[]}}):{score:number;issues:string[]}{
  let score=0;const issues:string[]=[];const title=page.title||'';const description=page.metaDescription||'';
  if(title.length>=30&&title.length<=65)score+=20;else issues.push('SEO title should be 30–65 characters');
  if(description.length>=120&&description.length<=165)score+=20;else issues.push('Meta description should be 120–165 characters');
  if(page.h1?.trim())score+=15;else issues.push('H1 is missing');
  if(page.canonical?.startsWith('http'))score+=15;else issues.push('Canonical URL is missing');
  if(page.published&&page.indexable)score+=15;else if(!page.published)issues.push('Page is draft');else issues.push('Page is noindex');
  if((page.intro||'').length>=80)score+=10;else issues.push('Add a useful page introduction');
  if(Array.isArray(page.faqs)&&page.faqs.length>0)score+=3;else issues.push('Add FAQ content');
  if(Array.isArray(page.keywords?.primary)&&page.keywords!.primary.length>0)score+=2;else issues.push('Add primary keywords');
  return {score,issues};
}
export async function seoDiagnostics(){
  const store=await readSeoStore();const pages:SeoDiagnostic[]=[];
  store.categories.forEach(page=>{const result=scorePage(page);pages.push({id:page.id,type:'category',path:`/jaipur/${page.slug}`,title:page.title,metaDescription:page.metaDescription,h1:page.h1,canonical:page.canonical,published:page.published,indexable:page.indexable,...result})});
  store.cities.forEach(page=>{const result=scorePage(page);pages.push({id:page.id,type:'city',path:`/${page.citySlug}`,title:page.title,metaDescription:page.metaDescription,h1:page.h1,canonical:page.canonical,published:page.published,indexable:page.indexable,...result})});
  store.services.forEach(page=>{const result=scorePage(page);pages.push({id:page.id,type:'service',path:`/jaipur/${page.slug}`,title:page.title,metaDescription:page.metaDescription,h1:page.h1,canonical:page.canonical,published:page.published,indexable:page.indexable,...result})});
  store.localities.forEach(page=>{const result=scorePage(page);pages.push({id:page.id,type:'locality',path:`/jaipur/${page.slug}`,title:page.title,metaDescription:page.metaDescription,h1:page.h1,canonical:page.canonical,published:page.published,indexable:page.indexable,...result})});
  store.serviceLocalities.forEach(page=>{const result=scorePage(page);pages.push({id:page.id,type:'service-locality',path:`/${page.citySlug}/${page.localitySlug}/${page.serviceSlug}`,title:page.title,metaDescription:page.metaDescription,h1:page.h1,canonical:page.canonical,published:page.published,indexable:page.indexable,...result})});
  const internalLinks=store.services.slice(0,40).map(service=>({page:service.h1,from:`/jaipur/${service.slug}`,suggestions:store.services.filter(item=>item.id!==service.id).slice(0,4).map(item=>({label:item.h1,url:`/jaipur/${item.slug}`}))}));
  const indexed=pages.filter(page=>page.published&&page.indexable).length;
  const siteUrl=store.config.siteUrl||'http://localhost:3000';
  return {pages,internalLinks,sitemap:{url:`${siteUrl.replace(/\/$/,'')}/sitemap.xml`,indexedCandidates:indexed,totalManagedPages:pages.length,lastCheckedAt:new Date().toISOString(),status:siteUrl.includes('localhost')?'Needs production domain':'Configured'},averageScore:pages.length?Math.round(pages.reduce((sum,page)=>sum+page.score,0)/pages.length):0,updatedAt:new Date().toISOString()};
}

export async function bulkUpdateSeo(input:{type:'category'|'city'|'service'|'locality'|'service-locality';ids:string[];fields:Partial<{title:string;metaDescription:string;h1:string;canonical:string;published:boolean;indexable:boolean}>}){
  const store=await readSeoStore();
  const ids=new Set(input.ids);
  const collection:Array<Record<string,unknown>>=input.type==='category'?(store.categories as unknown as Array<Record<string,unknown>>):input.type==='city'?(store.cities as unknown as Array<Record<string,unknown>>):input.type==='service'?(store.services as unknown as Array<Record<string,unknown>>):input.type==='locality'?(store.localities as unknown as Array<Record<string,unknown>>):(store.serviceLocalities as unknown as Array<Record<string,unknown>>);
  for(const row of collection){if(ids.has(String(row.id)))Object.assign(row,input.fields)}
  const value=input.type==='category'?{categories:collection}:input.type==='city'?{cities:collection}:input.type==='service'?{services:collection}:input.type==='locality'?{localities:collection}:{serviceLocalities:collection};
  const {saveSeoStore}=await import('./seo.js');return saveSeoStore(value as Partial<SeoStore>);
}
