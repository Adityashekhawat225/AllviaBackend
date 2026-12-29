import {createHmac,randomBytes} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import {MongoClient} from 'mongodb';
import type {Booking,BookingAddress} from './bookings';
import {logServerError} from './server-log';

export type AdminRole='super_admin'|'manager'|'sub_admin'|'operations'|'support';
export type AdminPermission='dashboard:read'|'bookings:read'|'bookings:update'|'customers:read'|'customers:write'|'support:read'|'support:write'|'invoices:read'|'invoices:write'|'catalog:read'|'catalog:write'|'content:write'|'seo:read'|'seo:write'|'locations:write'|'analytics:read'|'settings:read'|'settings:write'|'team:manage'|'security:manage';
export const ADMIN_ROLE_LABELS:Record<AdminRole,string>={super_admin:'Super Admin',manager:'Manager · read only',sub_admin:'Sub-admin',operations:'Operations',support:'Support'};
export const ALL_ADMIN_PERMISSIONS:AdminPermission[]=['dashboard:read','bookings:read','bookings:update','customers:read','customers:write','support:read','support:write','invoices:read','invoices:write','catalog:read','catalog:write','content:write','seo:read','seo:write','locations:write','analytics:read','settings:read','settings:write','team:manage','security:manage'];
const rolePermissions:Record<AdminRole,AdminPermission[]>={
  super_admin:ALL_ADMIN_PERMISSIONS,
  manager:['dashboard:read','bookings:read','customers:read','support:read','invoices:read','catalog:read','seo:read','analytics:read','settings:read'],
  sub_admin:[],
  operations:['dashboard:read','bookings:read','bookings:update','customers:read','support:read','support:write','invoices:read','catalog:read','locations:write'],
  support:['dashboard:read','bookings:read','customers:read','support:read','support:write','invoices:read'],
};
export function hasAdminPermission(role:AdminRole,permission:AdminPermission,overrides?:AdminPermission[]){return (overrides||rolePermissions[role]||[]).includes(permission)}
export function permissionsForRole(role:AdminRole){return [...(rolePermissions[role]||[])]}
export function permissionsForAccount(account:Pick<AdminAccount,'role'|'permissions'>){return account.role==='sub_admin'?[...(account.permissions||[])]:permissionsForRole(account.role)}

export type AdminAccount={id:string;email:string;name:string;role:AdminRole;permissions?:AdminPermission[];passwordHash:string;active:boolean;createdAt:string;updatedAt:string;lastLoginAt?:string};
export type CustomerProfile={id:string;name:string;phone:string;email?:string;notes?:string;tags:string[];createdAt:string;updatedAt:string};
export type CustomerHistoryItem={id:string;service:string;amount:number;status:string;createdAt:string;scheduledDate?:string;timeSlot?:string};
export type CustomerRecord=CustomerProfile & {bookings:number;spent:number;lastBooking?:string;segment:'New'|'Repeat'|'VIP';addresses:BookingAddress[];services:string[];history:CustomerHistoryItem[]};
export type SupportTicketStatus='Open'|'In progress'|'Resolved'|'Closed';
export type SupportTicketPriority='Low'|'Normal'|'High'|'Urgent';
export type SupportTicket={id:string;customerKey:string;customerName:string;phone:string;subject:string;description:string;status:SupportTicketStatus;priority:SupportTicketPriority;bookingId?:string;assignedTo?:string;createdAt:string;updatedAt:string};
export type InvoiceStatus='Draft'|'Issued'|'Paid'|'Refunded'|'Void';
export type Invoice={id:string;bookingId:string;customerName:string;phone:string;service:string;amount:number;status:InvoiceStatus;issuedAt:string;dueAt:string;items:Booking['items'];updatedAt:string};
export type ActivityLog={id:string;actorId:string;actorEmail:string;actorRole:AdminRole;action:string;entity:string;entityId?:string;details?:string;createdAt:string};
export type LoginEvent={id:string;email:string;role?:AdminRole;success:boolean;reason?:string;ip?:string;userAgent?:string;createdAt:string};
export type AdminSecurity={id:'primary';twoFactorEnabled:boolean;twoFactorSecret?:string;updatedAt:string};

const dataDir=path.resolve(process.cwd(),'data');
const paths={admins:path.join(dataDir,'admin-users.json'),profiles:path.join(dataDir,'customer-profiles.json'),tickets:path.join(dataDir,'support-tickets.json'),invoices:path.join(dataDir,'invoices.json'),activity:path.join(dataDir,'admin-activity.json'),logins:path.join(dataDir,'admin-login-history.json'),security:path.join(dataDir,'admin-security.json')};
let managementClient:MongoClient|undefined;
let mongoUnavailableUntil=0;
async function collection<T>(name:string){
  const uri=process.env.MONGODB_URI;
  if(!uri||Date.now()<mongoUnavailableUntil)return undefined;
  if(!managementClient)managementClient=new MongoClient(uri,{serverSelectionTimeoutMS:3000,connectTimeoutMS:3000,tls:true,tlsAllowInvalidCertificates:false});
  try{await managementClient.connect();return managementClient.db().collection<T>(name)}catch{mongoUnavailableUntil=Date.now()+60000;return undefined}
}
async function readRecords<T extends {id?:string}>(name:string,file:string):Promise<T[]>{
  try{const dbCollection=await collection<T>(name);if(dbCollection)return await dbCollection.find({}).sort({createdAt:-1}).limit(10000).toArray() as T[]}catch(error){logServerError(`${name} read fallback`,error)}
  try{const value=JSON.parse(await readFile(file,'utf8'));return Array.isArray(value)?value:[]}catch{return []}
}
async function upsertRecord<T extends {id:string}>(name:string,file:string,value:T){
  try{const dbCollection=await collection<T>(name);if(dbCollection){await dbCollection.replaceOne({id:value.id} as any,value,{upsert:true});return value}}catch(error){logServerError(`${name} write fallback`,error)}
  const current=await readRecords<T>(name,file);const next=current.some(item=>item.id===value.id)?current.map(item=>item.id===value.id?value:item):[value,...current];await mkdir(dataDir,{recursive:true});await writeFile(file,JSON.stringify(next,null,2),'utf8');return value;
}
async function replaceRecords<T extends {id:string}>(name:string,file:string,values:T[]){
  for(const value of values)await upsertRecord(name,file,value);
  return values;
}

export async function readAdminAccounts(env?:{email:string;passwordHash:string;role?:string}){
  const stored=await readRecords<AdminAccount>('admin_users',paths.admins);
  const accounts=[...stored];
  if(env?.email&&env.passwordHash&&!accounts.some(account=>account.email===env.email))accounts.unshift({id:'env-admin',email:env.email,name:'Admin',role:env.role==='manager'||env.role==='sub_admin'||env.role==='operations'||env.role==='support'?env.role:'super_admin',passwordHash:env.passwordHash,active:true,createdAt:new Date(0).toISOString(),updatedAt:new Date().toISOString()});
  return accounts;
}
export async function findAdminAccount(email:string,env?:{email:string;passwordHash:string;role?:string}){return (await readAdminAccounts(env)).find(account=>account.active&&account.email.toLowerCase()===email.toLowerCase())}
export async function createAdminAccount(input:{email:string;name:string;role:AdminRole;password:string;permissions?:AdminPermission[]}){const now=new Date().toISOString();const account:AdminAccount={id:`admin-${Date.now()}-${randomBytes(3).toString('hex')}`,email:input.email.toLowerCase(),name:input.name.trim(),role:input.role,permissions:input.role==='sub_admin'?[...(input.permissions||[])]:undefined,passwordHash:await bcrypt.hash(input.password,12),active:true,createdAt:now,updatedAt:now};return upsertRecord('admin_users',paths.admins,account)}
export async function updateAdminAccount(id:string,input:Partial<Pick<AdminAccount,'name'|'role'|'permissions'|'active'|'passwordHash'>>){const accounts=await readRecords<AdminAccount>('admin_users',paths.admins);const current=accounts.find(account=>account.id===id);if(!current)return undefined;const role=input.role||current.role;const next={...current,...input,role,permissions:role==='sub_admin'?[...(input.permissions||current.permissions||[])]:undefined,updatedAt:new Date().toISOString()};return upsertRecord('admin_users',paths.admins,next)}

export function customerKey(phone:string,name:string){return encodeURIComponent((phone||name).trim().toLowerCase())}
export function buildCustomerRecords(bookings:Booking[],profiles:CustomerProfile[]):CustomerRecord[]{
  const profileMap=new Map(profiles.map(profile=>[profile.id,profile]));
  const grouped=new Map<string,Booking[]>();
  bookings.forEach(booking=>{const key=customerKey(booking.phone,booking.customerName);grouped.set(key,[...(grouped.get(key)||[]),booking])});
  return Array.from(grouped.entries()).map(([key,items])=>{
    const latest=[...items].sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0];
    const existing=profileMap.get(key);const spent=items.reduce((sum,item)=>sum+Number(item.amount||0),0);const count=items.length;
    const addresses=items.map(item=>item.serviceAddress).filter((item):item is BookingAddress=>Boolean(item)).filter((item,index,array)=>array.findIndex(value=>`${value.line1}|${value.pincode}`===`${item.line1}|${item.pincode}`)===index);
    const segment:CustomerRecord['segment']=spent>=10000||count>=5?'VIP':count>1?'Repeat':'New';
    const history:CustomerHistoryItem[]=[...items].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(item=>({id:item.id,service:item.service,amount:Number(item.amount||0),status:item.status,createdAt:item.createdAt,scheduledDate:item.scheduledDate,timeSlot:item.timeSlot}));
    return {id:key,name:existing?.name||latest.customerName,phone:existing?.phone||latest.phone,email:existing?.email,notes:existing?.notes,tags:existing?.tags||[],createdAt:existing?.createdAt||items[items.length-1].createdAt,updatedAt:existing?.updatedAt||latest.createdAt,bookings:count,spent,lastBooking:latest.createdAt,segment,addresses,services:Array.from(new Set(items.map(item=>item.service).filter(Boolean))),history};
  }).sort((a,b)=>(b.lastBooking||'').localeCompare(a.lastBooking||''));
}
export async function readCustomerProfiles(){return readRecords<CustomerProfile>('customer_profiles',paths.profiles)}
export async function saveCustomerProfile(id:string,input:Partial<CustomerProfile>){const profiles=await readCustomerProfiles();const current=profiles.find(profile=>profile.id===id);const now=new Date().toISOString();const next:CustomerProfile={id,name:typeof input.name==='string'&&input.name.trim()?input.name.trim():current?.name||'Customer',phone:typeof input.phone==='string'?input.phone.trim():current?.phone||'',email:typeof input.email==='string'?input.email.trim():current?.email,notes:typeof input.notes==='string'?input.notes.slice(0,1000):current?.notes,tags:Array.isArray(input.tags)?input.tags.map(value=>String(value).trim()).filter(Boolean).slice(0,20):current?.tags||[],createdAt:current?.createdAt||now,updatedAt:now};return upsertRecord('customer_profiles',paths.profiles,next)}

export async function readSupportTickets(){return readRecords<SupportTicket>('support_tickets',paths.tickets)}
export async function createSupportTicket(input:Partial<SupportTicket>){const now=new Date().toISOString();return upsertRecord('support_tickets',paths.tickets,{id:`TKT-${Date.now().toString().slice(-8)}`,customerKey:String(input.customerKey||''),customerName:String(input.customerName||'').slice(0,120),phone:String(input.phone||'').slice(0,20),subject:String(input.subject||'').slice(0,180),description:String(input.description||'').slice(0,2000),status:input.status==='In progress'||input.status==='Resolved'||input.status==='Closed'?input.status:'Open',priority:input.priority==='Low'||input.priority==='High'||input.priority==='Urgent'?input.priority:'Normal',bookingId:input.bookingId?String(input.bookingId).slice(0,80):undefined,assignedTo:input.assignedTo?String(input.assignedTo).slice(0,120):undefined,createdAt:now,updatedAt:now})}
export async function updateSupportTicket(id:string,input:Partial<SupportTicket>){const tickets=await readSupportTickets();const current=tickets.find(ticket=>ticket.id===id);if(!current)return undefined;return upsertRecord('support_tickets',paths.tickets,{...current,status:input.status&&['Open','In progress','Resolved','Closed'].includes(input.status)?input.status:current.status,priority:input.priority&&['Low','Normal','High','Urgent'].includes(input.priority)?input.priority:current.priority,assignedTo:typeof input.assignedTo==='string'?input.assignedTo.slice(0,120):current.assignedTo,updatedAt:new Date().toISOString()})}

export function buildInvoices(bookings:Booking[],stored:Invoice[]):Invoice[]{const storedMap=new Map(stored.map(invoice=>[invoice.bookingId,invoice]));return bookings.map(booking=>{const existing=storedMap.get(booking.id);if(existing)return existing;const status:InvoiceStatus=booking.status==='Cancelled'?'Void':'Issued';return {id:`INV-${booking.id}`,bookingId:booking.id,customerName:booking.customerName,phone:booking.phone,service:booking.service,amount:Number(booking.amount||0),status,issuedAt:booking.createdAt,dueAt:booking.createdAt,items:booking.items,updatedAt:booking.createdAt}}).sort((a,b)=>b.issuedAt.localeCompare(a.issuedAt))}
export async function readInvoices(){return readRecords<Invoice>('invoices',paths.invoices)}
export async function updateInvoice(id:string,status:InvoiceStatus){const invoices=await readInvoices();const current=invoices.find(invoice=>invoice.id===id);if(!current)return undefined;return upsertRecord('invoices',paths.invoices,{...current,status,updatedAt:new Date().toISOString()})}

export async function readActivityLogs(){return readRecords<ActivityLog>('admin_activity',paths.activity)}
export async function recordActivity(input:Omit<ActivityLog,'id'|'createdAt'>){const item:ActivityLog={...input,id:`ACT-${Date.now()}-${randomBytes(3).toString('hex')}`,createdAt:new Date().toISOString()};await upsertRecord('admin_activity',paths.activity,item);return item}
export async function readLoginHistory(){return readRecords<LoginEvent>('admin_login_history',paths.logins)}
export async function recordLoginEvent(input:Omit<LoginEvent,'id'|'createdAt'>){const item:LoginEvent={...input,id:`LOGIN-${Date.now()}-${randomBytes(3).toString('hex')}`,createdAt:new Date().toISOString()};await upsertRecord('admin_login_history',paths.logins,item);return item}

export async function readAdminSecurity():Promise<AdminSecurity>{try{const dbCollection=await collection<AdminSecurity>('admin_security');const stored=await dbCollection?.findOne({id:'primary'});if(stored)return stored}catch(error){logServerError('Admin security read fallback',error)}try{return JSON.parse(await readFile(paths.security,'utf8')) as AdminSecurity}catch{return {id:'primary',twoFactorEnabled:false,updatedAt:new Date(0).toISOString()}}}
export async function saveAdminSecurity(value:AdminSecurity){try{const dbCollection=await collection<AdminSecurity>('admin_security');if(dbCollection){await dbCollection.replaceOne({id:'primary'},value,{upsert:true});return value}}catch(error){logServerError('Admin security write fallback',error)}await mkdir(dataDir,{recursive:true});await writeFile(paths.security,JSON.stringify(value,null,2),'utf8');return value}
const base32Alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buffer:Buffer){let bits=0;let value=0;let output='';for(const byte of buffer){value=(value<<8)|byte;bits+=8;while(bits>=5){output+=base32Alphabet[(value>>>(bits-5))&31];bits-=5}}if(bits>0)output+=base32Alphabet[(value<<(5-bits))&31];return output}
function base32Decode(value:string){let bits=0;let buffer=0;const bytes:number[]=[];for(const character of value.toUpperCase().replace(/=+$/,'')){const index=base32Alphabet.indexOf(character);if(index<0)continue;buffer=(buffer<<5)|index;bits+=5;if(bits>=8){bytes.push((buffer>>>(bits-8))&255);bits-=8}}return Buffer.from(bytes)}
export function createTwoFactorSetup(email:string){const secret=base32Encode(randomBytes(20));return {secret,otpauth:`otpauth://totp/${encodeURIComponent('Allvia')}%3A${encodeURIComponent(email)}?secret=${secret}&issuer=Allvia&algorithm=SHA1&digits=6&period=30`}}
function totpCode(secret:string,at=Date.now()){const counter=Math.floor(at/30000);const data=Buffer.alloc(8);data.writeUInt32BE(Math.floor(counter/0x100000000),0);data.writeUInt32BE(counter>>>0,4);const digest=createHmac('sha1',base32Decode(secret)).update(data).digest();const offset=digest[digest.length-1]&15;const code=((digest[offset]&127)<<24)|((digest[offset+1]&255)<<16)|((digest[offset+2]&255)<<8)|(digest[offset+3]&255);return String(code%1000000).padStart(6,'0')}
export function verifyTwoFactorCode(secret:string,code:string){const clean=code.replace(/\D/g,'');return [ -1,0,1].some(offset=>totpCode(secret,Date.now()+offset*30000)===clean)}
