import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {analyticsSnapshot} from './analytics';
import {logServerError} from './server-log';

export type BookingStatus='Pending'|'Confirmed'|'Completed'|'Cancelled';
export type BookingItem={serviceId:string;service:string;subService:string;childService:string;planId:string;planName:string;quantity:number;amount:number;duration?:string};
export type BookingAddress={line1:string;area:string;city:string;state?:string;pincode:string;source:'current'|'manual';latitude?:number;longitude?:number;accuracy?:number};
export type Booking={id:string;customerName:string;phone:string;service:string;area:string;city:string;serviceAddress?:BookingAddress;scheduledAt:string;scheduledDate?:string;timeSlot?:string;slotStart?:string;slotEnd?:string;amount:number;items:BookingItem[];status:BookingStatus;createdAt:string};

const bookingsFile=path.resolve(process.cwd(),'data/bookings.json');
let bookingClient:MongoClient|undefined;
let mongoUnavailableUntil=0;

async function bookingsCollection(){
  const mongoUri=process.env.MONGODB_URI;
  if(!mongoUri||Date.now()<mongoUnavailableUntil)return undefined;
  if(!bookingClient)bookingClient=new MongoClient(mongoUri,{serverSelectionTimeoutMS:3000,connectTimeoutMS:3000});
  try{await bookingClient.connect();return bookingClient.db().collection<Booking & {_id?:unknown}>('bookings')}catch{mongoUnavailableUntil=Date.now()+60000;return undefined}
}

export async function readBookings():Promise<Booking[]>{
  try{
    const collection=await bookingsCollection();
    if(collection)return await collection.find({}).sort({createdAt:-1}).toArray() as Booking[];
  }catch(error){logServerError('Mongo bookings read fallback',error)}
  try{const value=JSON.parse(await readFile(bookingsFile,'utf8'));return Array.isArray(value)?value:[]}catch{return []}
}

export async function createBooking(input:Partial<Booking> & {items?:BookingItem[]}):Promise<Booking>{
  const items=Array.isArray(input.items)?input.items.map(item=>({...item,quantity:Math.max(1,Number(item.quantity||1)),amount:Number(item.amount||0)})):[];
  const itemTotal=items.reduce((total,item)=>total+item.amount*item.quantity,0);
  const booking:Booking={
    id:`MY-${Date.now().toString().slice(-8)}`,
    customerName:String(input.customerName||'').trim(),
    phone:String(input.phone||'').trim(),
    service:String(input.service||'').trim(),
    area:String(input.area||'').trim(),
    city:String(input.city||'').trim(),
    ...(input.serviceAddress ? {serviceAddress:{line1:String(input.serviceAddress.line1||'').trim(),area:String(input.serviceAddress.area||'').trim(),city:String(input.serviceAddress.city||'').trim(),pincode:String(input.serviceAddress.pincode||'').trim(),source:input.serviceAddress.source==='manual'?'manual':'current',...(typeof input.serviceAddress.latitude==='number'?{latitude:input.serviceAddress.latitude}:{}),...(typeof input.serviceAddress.longitude==='number'?{longitude:input.serviceAddress.longitude}:{}),...(typeof input.serviceAddress.accuracy==='number'?{accuracy:input.serviceAddress.accuracy}: {})}} : {}),
    scheduledAt:String(input.scheduledAt||new Date().toISOString()),
    ...(input.scheduledDate ? {scheduledDate:String(input.scheduledDate).trim()} : {}),
    ...(input.timeSlot ? {timeSlot:String(input.timeSlot).trim()} : {}),
    ...(input.slotStart ? {slotStart:String(input.slotStart).trim()} : {}),
    ...(input.slotEnd ? {slotEnd:String(input.slotEnd).trim()} : {}),
    amount:Number(input.amount??itemTotal),
    items,
    status:'Pending',
    createdAt:new Date().toISOString(),
  };
  try{
    const collection=await bookingsCollection();
    if(collection){await collection.insertOne(booking);return booking}
  }catch(error){logServerError('Mongo booking write fallback',error)}
  const current=await readBookings();
  current.unshift(booking);
  await mkdir(path.dirname(bookingsFile),{recursive:true});
  await writeFile(bookingsFile,JSON.stringify(current,null,2),'utf8');
  return booking;
}

export async function updateBookingStatus(id:string,status:BookingStatus):Promise<Booking|undefined>{
  try{
    const collection=await bookingsCollection();
    if(collection){
      const result=await collection.updateOne({id},{$set:{status}});
      if(result.matchedCount)return await collection.findOne({id}) as Booking|undefined;
    }
  }catch(error){logServerError('Mongo booking status fallback',error)}
  const current=await readBookings();
  const index=current.findIndex(booking=>booking.id===id);
  if(index<0)return undefined;
  current[index]={...current[index],status};
  await mkdir(path.dirname(bookingsFile),{recursive:true});
  await writeFile(bookingsFile,JSON.stringify(current,null,2),'utf8');
  return current[index];
}

export async function dashboardSnapshot(){
  const bookings=await readBookings();
  const revenue=bookings.reduce((total,booking)=>total+Number(booking.amount||0),0);
  const serviceMap=new Map<string,number>();
  bookings.forEach(booking=>serviceMap.set(booking.service,(serviceMap.get(booking.service)||0)+1));
  const serviceMix=Array.from(serviceMap.entries()).sort((a,b)=>b[1]-a[1]).map(([name,count])=>({name,count}));
  const dayKeys=Array.from({length:7},(_,index)=>{const date=new Date();date.setDate(date.getDate()-(6-index));return date.toISOString().slice(0,10)});
  const bookingsTrend=dayKeys.map(day=>({day,count:bookings.filter(booking=>booking.createdAt.slice(0,10)===day).length}));
  return {metrics:{revenue,bookings:bookings.length,activeProfessionals:0,averageRating:0},serviceMix,bookingsTrend,recentBookings:bookings.slice(0,8),...(await analyticsSnapshot()),updatedAt:new Date().toISOString()};
}
