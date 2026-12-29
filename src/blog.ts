import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {logServerError} from './server-log';

export type BlogPost={
  id:string;
  slug:string;
  title:string;
  metaDescription:string;
  h1:string;
  excerpt:string;
  body:string;
  author:string;
  publishedAt:string;
  updatedAt:string;
  published:boolean;
  indexable:boolean;
  canonical?:string;
  ogImage?:string;
  keywords:string[];
  relatedServiceIds:string[];
};

const blogFile=path.resolve(process.cwd(),'data/blogs.json');
let blogClient:MongoClient|undefined;
let mongoUnavailableUntil=0;

async function blogCollection(){
  const mongoUri=process.env.MONGODB_URI;
  if(!mongoUri||Date.now()<mongoUnavailableUntil)return undefined;
  if(!blogClient)blogClient=new MongoClient(mongoUri,{serverSelectionTimeoutMS:3000,connectTimeoutMS:3000});
  try{await blogClient.connect();return blogClient.db().collection<BlogPost & {_id:string}>('blog_posts')}catch{mongoUnavailableUntil=Date.now()+60000;return undefined}
}

export async function readBlogs():Promise<BlogPost[]>{
  try{
    const collection=await blogCollection();
    if(collection){const rows=await collection.find({}).sort({publishedAt:-1}).toArray();if(rows.length)return rows.map(({_id,...row})=>row)}
  }catch(error){logServerError('Mongo blog read fallback',error)}
  try{const rows=JSON.parse(await readFile(blogFile,'utf8'));return Array.isArray(rows)?rows:[]}catch{return []}
}

export async function saveBlogs(posts:BlogPost[]):Promise<BlogPost[]>{
  try{
    const collection=await blogCollection();
    if(collection){await collection.deleteMany({});if(posts.length)await collection.insertMany(posts.map(post=>({...post,_id:post.id})));return posts}
  }catch(error){logServerError('Mongo blog write fallback',error)}
  await mkdir(path.dirname(blogFile),{recursive:true});await writeFile(blogFile,JSON.stringify(posts,null,2),'utf8');return posts;
}

export function publicBlogs(posts:BlogPost[]){return posts.filter(post=>post.published).sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt));}
