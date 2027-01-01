import express, {NextFunction, Request, Response} from 'express';
import cors from 'cors';
import helmet from 'helmet';
import {rateLimit} from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import {MongoClient, ObjectId} from 'mongodb';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import 'dotenv/config';
import {readHomeContent,writeHomeContent} from './content';
import {CatalogRow,readCatalog,saveCatalog} from './catalog';
import {BookingStatus,createBooking,dashboardSnapshot,readBookings,updateBookingStatus} from './bookings';
import type {BookingAddress} from './bookings';
import {analyticsSnapshot,trackEvent} from './analytics';
import {activeServiceCatalog,readServiceCatalog,saveServiceCatalog,ServiceCatalogItem} from './service-catalog';
import {publicSeoStore,readSeoStore,saveSeoStore,SeoStore} from './seo';
import {BlogPost,publicBlogs,readBlogs,saveBlogs} from './blog';
import {readServiceArea,saveServiceArea,serviceAreaCheck,ServiceAreaConfig,SERVICE_UNAVAILABLE_MESSAGE} from './service-area';
import {readAppSettings,saveAppSettings,AppSettings} from './settings';
import {ALL_ADMIN_PERMISSIONS,AdminPermission,AdminRole,ADMIN_ROLE_LABELS,buildCustomerRecords,buildInvoices,createAdminAccount,createSupportTicket,findAdminAccount,permissionsForAccount,permissionsForRole,readActivityLogs,readAdminAccounts,readAdminSecurity,readCustomerProfiles,readInvoices,readLoginHistory,readSupportTickets,recordActivity,recordLoginEvent,saveAdminSecurity,saveCustomerProfile,updateAdminAccount,updateInvoice,updateSupportTicket,verifyTwoFactorCode,createTwoFactorSetup,AdminSecurity,InvoiceStatus} from './admin-management';
import {bulkUpdateSeo,readSeoControl,saveSeoControl,seoDiagnostics} from './seo-control';
import {logServerError} from './server-log';

const BOOKING_SLOTS=Array.from({length:14},(_,index)=>{
  const start=7+index;
  const end=start+1;
  return {value:`${String(start).padStart(2,'0')}:00-${String(end).padStart(2,'0')}:00`,start:`${String(start).padStart(2,'0')}:00`,end:`${String(end).padStart(2,'0')}:00`};
});
const BOOKING_SLOT_VALUES=new Set(BOOKING_SLOTS.map(slot=>slot.value));
function localDateString(reference=new Date()){return `${reference.getFullYear()}-${String(reference.getMonth()+1).padStart(2,'0')}-${String(reference.getDate()).padStart(2,'0')}`;}
function bookingSlotHasStarted(dateValue:string,slotValue:string,reference=new Date()){
  if(dateValue!==localDateString(reference))return false;
  const start=BOOKING_SLOTS.find(slot=>slot.value===slotValue)?.start;
  if(!start)return false;
  const [hours,minutes]=start.split(':').map(Number);
  return hours*60+minutes<reference.getHours()*60+reference.getMinutes();
}

type User={_id?:ObjectId;email?:string;phone?:string;name:string;passwordHash:string;role?:string;createdAt:Date};
type AdminSession={_id:string;email:string;role:AdminRole;createdAt:Date;expiresAt:Date;revokedAt?:Date};
type AdminPrincipal={id:string;email:string;role:AdminRole;permissions:AdminPermission[]};
type AdminRequest=Request & {adminPrincipal?:AdminPrincipal};
const app=express();
const port=Number(process.env.PORT||4015);
const mongoUri=process.env.MONGODB_URI;
const jwtSecret=process.env.JWT_SECRET;
const adminEmail=(process.env.ADMIN_EMAIL||'').trim().toLowerCase();
const adminPasswordHash=process.env.ADMIN_PASSWORD_HASH||'';
const adminRole=(process.env.ADMIN_ROLE||'super_admin') as AdminRole;
let client:MongoClient|undefined;
let healthClient:MongoClient|undefined;
let healthSnapshot:{configured:boolean;connected:boolean;checkedAt:string;errorClass?:string}|undefined;
let adminSessionIndexReady=false;
const localAdminSessions=new Map<string,AdminSession>();
const isProduction=process.env.NODE_ENV==='production';
const localDevelopmentOrigins=new Set(['http://localhost:3000','http://localhost:3001']);
const liveApiOrigin='https://api.allvia.in';
const configuredOrigins=`${process.env.CLIENT_ORIGINS||''},${process.env.CLIENT_ORIGIN||''},${process.env.ADMIN_ORIGINS||''},${process.env.ADMIN_ORIGIN||''}`.split(',').map(value=>value.trim()).filter(value=>Boolean(value)&&(!isProduction||!localDevelopmentOrigins.has(value)));
const allowedOrigins=new Set([liveApiOrigin,...configuredOrigins,...(isProduction?[]:localDevelopmentOrigins)]);
const adminSessionCookieName='myapp_admin_session';
const adminCsrfCookieName='myapp_admin_csrf';
const adminSessionMaxAge=12*60*60;
const cookieSecure=isProduction||process.env.COOKIE_SECURE==='true';
const requestedSameSite=(process.env.COOKIE_SAME_SITE||'lax').toLowerCase();
const cookieSameSite: 'Strict'|'Lax'|'None'=requestedSameSite==='strict'?'Strict':requestedSameSite==='none'&&cookieSecure?'None':'Lax';
const cookieDomain=(process.env.COOKIE_DOMAIN||'').trim()||undefined;

app.disable('x-powered-by');
app.set('trust proxy',process.env.TRUST_PROXY==='true'?1:false);
app.use(helmet({crossOriginEmbedderPolicy:false,referrerPolicy:{policy:'strict-origin-when-cross-origin'}}));
const corsMiddleware=cors({
  origin:(origin,callback)=>callback(null,!origin||allowedOrigins.has(origin)),
  credentials:true,
  methods:['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'],
  allowedHeaders:['Content-Type','Authorization','X-CSRF-Token'],
  optionsSuccessStatus:204,
});
app.use((req,res,next)=>{
  const origin=req.header('origin');
  if(origin&&!allowedOrigins.has(origin))return res.status(403).json({message:'CORS origin is not allowed'});
  return corsMiddleware(req,res,next);
});
// SEO Centre saves the full catalog-aware SEO document, including FAQs and
// service plans. Keep a bounded but practical request size for that admin API.
app.use(express.json({limit:'2mb'}));

const apiLimiter=rateLimit({windowMs:15*60*1000,max:300,standardHeaders:'draft-7',legacyHeaders:false,message:{message:'Too many requests. Please try again later.'}});
const authLimiter=rateLimit({windowMs:15*60*1000,max:8,standardHeaders:'draft-7',legacyHeaders:false,skipSuccessfulRequests:true,message:{message:'Too many login attempts. Please try again later.'}});
app.use('/api',apiLimiter);
app.use('/api/auth/login',authLimiter);
app.use('/api/admin/auth/login',authLimiter);

function cleanText(value:unknown,maxLength:number):string{
  return typeof value==='string'?value.trim().replace(/[\u0000-\u001F\u007F]/g,'').slice(0,maxLength):'';
}

function isPlainRecord(value:unknown):value is Record<string,unknown>{
  return Boolean(value&&typeof value==='object'&&!Array.isArray(value));
}

function safeAdminPermissions(value:unknown):AdminPermission[]{
  if(!Array.isArray(value))return [];
  return value.filter((permission):permission is AdminPermission=>ALL_ADMIN_PERMISSIONS.includes(permission as AdminPermission));
}

function readCookie(req:Request,name:string):string{
  const header=req.headers.cookie;
  if(typeof header!=='string')return '';
  const entry=header.split(';').map(value=>value.trim()).find(value=>value.startsWith(`${name}=`));
  return entry?entry.slice(name.length+1):'';
}

function cookieHeader(name:string,value:string,maxAge:number,httpOnly:boolean):string{
  const parts=[`${name}=${value}`,'Path=/',`Max-Age=${Math.max(0,Math.floor(maxAge))}`,`SameSite=${cookieSameSite}`];
  if(httpOnly)parts.push('HttpOnly');
  if(cookieSecure)parts.push('Secure');
  if(cookieDomain)parts.push(`Domain=${cookieDomain}`);
  return parts.join('; ');
}

function setAdminSessionCookies(res:Response,token:string):void{
  const csrfToken=randomBytes(32).toString('hex');
  res.setHeader('Set-Cookie',[
    cookieHeader(adminSessionCookieName,token,adminSessionMaxAge,true),
    cookieHeader(adminCsrfCookieName,csrfToken,adminSessionMaxAge,false),
  ]);
}

function clearAdminSessionCookies(res:Response):void{
  res.setHeader('Set-Cookie',[
    cookieHeader(adminSessionCookieName,'',0,true),
    cookieHeader(adminCsrfCookieName,'',0,false),
  ]);
}

function sameSecret(left:string,right:string):boolean{
  if(!left||!right)return false;
  const leftBuffer=Buffer.from(left);
  const rightBuffer=Buffer.from(right);
  return leftBuffer.length===rightBuffer.length&&timingSafeEqual(leftBuffer,rightBuffer);
}

function requireCsrf(req:Request,res:Response,next:NextFunction){
  if(['GET','HEAD','OPTIONS'].includes(req.method))return next();
  const cookieToken=readCookie(req,adminCsrfCookieName);
  const headerToken=req.header('x-csrf-token')||'';
  if(!sameSecret(cookieToken,headerToken))return res.status(403).json({message:'CSRF validation failed'});
  return next();
}

function adminStateChangeCsrf(req:Request,res:Response,next:NextFunction){
  if(req.path==='/auth/login')return next();
  return requireCsrf(req,res,next);
}

function validFiniteAmount(value:unknown):value is number{
  const amount=Number(value);
  return Number.isFinite(amount)&&amount>=0&&amount<=1000000;
}

type SafeOrderItem={serviceId:string;service:string;subService:string;childService:string;planId:string;planName:string;quantity:number;amount:number;duration?:string};
function normalizeOrderItems(value:unknown):SafeOrderItem[]|null{
  if(!Array.isArray(value)||value.length<1||value.length>20)return null;
  const items:SafeOrderItem[]=[];
  for(const raw of value){
    if(!isPlainRecord(raw))return null;
    const quantity=Number(raw.quantity??1);
    const amount=Number(raw.amount??raw.price);
    const item={
      serviceId:cleanText(raw.serviceId,120),
      service:cleanText(raw.service,160),
      subService:cleanText(raw.subServiceId??raw.subService,160),
      childService:cleanText(raw.childServiceId??raw.childService,160),
      planId:cleanText(raw.planId,120),
      planName:cleanText(raw.planName,160),
      duration:cleanText(raw.duration,80)||undefined,
      quantity,
      amount,
    };
    if(Object.values(item).some(value=>value===undefined&&false)||!item.serviceId||!item.service||!item.subService||!item.childService||!item.planId||!item.planName||!Number.isInteger(quantity)||quantity<1||quantity>20||!validFiniteAmount(amount))return null;
    items.push(item);
  }
  return items;
}

function isValidServiceAddress(value:unknown):boolean{
  if(!value||typeof value!=='object')return false;
  const address=value as Record<string,unknown>;
  return typeof address.line1==='string'&&address.line1.trim().length>=1&&typeof address.area==='string'&&address.area.trim().length>=2&&typeof address.city==='string'&&address.city.trim().length>=2&&typeof address.pincode==='string'&&/^[1-9][0-9]{5}$/.test(address.pincode.trim())&&(['current','manual'] as unknown[]).includes(address.source);
}

function normalizeServiceAddress(value:unknown):BookingAddress|undefined{
  if(value===undefined)return undefined;
  if(!isValidServiceAddress(value))return undefined;
  const address=value as Record<string,unknown>;
  return {
    line1:cleanText(address.line1,240),
    area:cleanText(address.area,160),
    city:cleanText(address.city,120),
    ...(typeof address.state==='string'&&cleanText(address.state,120)?{state:cleanText(address.state,120)}:{}),
    pincode:cleanText(address.pincode,6),
    source:address.source as 'current'|'manual',
    ...(Number.isFinite(Number(address.latitude))?{latitude:Number(address.latitude)}:{}),
    ...(Number.isFinite(Number(address.longitude))?{longitude:Number(address.longitude)}:{}),
    ...(Number.isFinite(Number(address.accuracy))?{accuracy:Number(address.accuracy)}:{}),
  };
}

app.use('/api/orders',async(req,res,next)=>{
  if(req.method!=='POST')return next();
  try{
    if(!isPlainRecord(req.body)||!isValidServiceAddress(req.body.serviceAddress))return res.status(400).json({message:'A complete service address with a valid 6-digit pincode is required'});
    const body=req.body;
    const items=normalizeOrderItems(body.items);
    const customerName=cleanText(body.customerName,100);
    const phone=cleanText(body.phone,20);
    const scheduledDate=cleanText(body.scheduledDate,10);
    const timeSlot=cleanText(body.timeSlot,20);
    if(customerName.length<2)return res.status(400).json({message:'Name is required'});
    if(!/^\+?[0-9\s-]{10,15}$/.test(phone))return res.status(400).json({message:'Valid phone number is required'});
    if(!items)return res.status(400).json({message:'Valid service plan items are required'});
    if(!/^\d{4}-\d{2}-\d{2}$/.test(scheduledDate)||scheduledDate<localDateString())return res.status(400).json({message:'Choose today or a future service date'});
    if(!BOOKING_SLOT_VALUES.has(timeSlot))return res.status(400).json({message:'Choose a valid one-hour slot between 7 AM and 9 PM'});
    if(bookingSlotHasStarted(scheduledDate,timeSlot))return res.status(400).json({message:'That time slot has already started. Choose a later slot.'});
     const safeAddress=normalizeServiceAddress(body.serviceAddress);
     if(!safeAddress)return res.status(400).json({message:'A complete service address with a valid 6-digit pincode is required'});
    const serviceArea=await readServiceArea();
     const coverage=serviceAreaCheck(safeAddress,serviceArea);
    if(!coverage.available)return res.status(409).json({code:'LOCATION_NOT_SERVICED',message:coverage.message||SERVICE_UNAVAILABLE_MESSAGE,serviceArea:{city:serviceArea.city,state:serviceArea.state}});
    const catalog=await readServiceCatalog();
    const verifiedItems=items.map(item=>{
      const service=catalog.find(value=>value.id===item.serviceId&&value.active);
      const subService=service?.subServices.find(value=>value.id===item.subService&&value.active);
      const childService=subService?.children.find(value=>value.id===item.childService&&value.active);
      const plan=childService?.plans.find(value=>value.id===item.planId&&value.active);
      if(!service||!subService||!childService||!plan)return null;
      return {...item,service:service.name,subService:subService.name,childService:childService.name,planName:plan.name,duration:plan.duration,amount:plan.price};
    });
    if(verifiedItems.some(item=>item===null))return res.status(400).json({message:'One or more service plans are no longer available'});
    const safeItems=verifiedItems as SafeOrderItem[];
    const selectedSlot=BOOKING_SLOTS.find(slot=>slot.value===timeSlot)!;
    const scheduledAtValue=cleanText(body.scheduledAt,40);
    req.body={customerName,phone,area:safeAddress.area,city:safeAddress.city,serviceAddress:safeAddress,scheduledDate,timeSlot,slotStart:selectedSlot.start,slotEnd:selectedSlot.end,scheduledAt:scheduledAtValue&&!Number.isNaN(Date.parse(scheduledAtValue))?scheduledAtValue:new Date(scheduledDate+'T'+selectedSlot.start+':00').toISOString(),service:cleanText(body.service,240)||safeItems.map(item=>item.service).filter((value,index,values)=>values.indexOf(value)===index).join(', '),amount:safeItems.reduce((total,item)=>total+item.amount*item.quantity,0),items:safeItems};
    return next();
  }catch(error){logServerError('Order service-area validation',error);return res.status(503).json({message:'Service availability could not be verified'});}
});

async function usersCollection(){
  if(!mongoUri) throw new Error('MONGODB_URI is not configured');
  if(!client) client=new MongoClient(mongoUri,{serverSelectionTimeoutMS:3000,connectTimeoutMS:3000,tls:true,tlsAllowInvalidCertificates:false});
  await client.connect();
  return client.db().collection<User>('users');
}

async function adminSessionsCollection(){
  if(!mongoUri)throw new Error('MONGODB_URI is not configured');
  if(!client)client=new MongoClient(mongoUri,{serverSelectionTimeoutMS:3000,connectTimeoutMS:3000,tls:true,tlsAllowInvalidCertificates:false});
  await client.connect();
  const collection=client.db().collection<AdminSession>('admin_sessions');
  if(!adminSessionIndexReady){
    await collection.createIndex({expiresAt:1},{expireAfterSeconds:0,name:'admin_sessions_expiry'});
    adminSessionIndexReady=true;
  }
  return collection;
}

function safeToken(user:User){
  if(!jwtSecret) throw new Error('JWT_SECRET is not configured');
  return jwt.sign({sub:user._id?.toString(),email:user.email,role:user.role||'customer'},jwtSecret,{expiresIn:'7d'});
}

function adminToken(account:{id:string;email:string;role:AdminRole}){
  if(!jwtSecret) throw new Error('JWT_SECRET is not configured');
  const jti=randomBytes(24).toString('hex');
  return {jti,token:jwt.sign({sub:account.id,email:account.email,role:account.role},jwtSecret,{expiresIn:'12h',issuer:'myapp-admin',audience:'admin',jwtid:jti})};
}

async function requireAdmin(req:Request,res:Response,next:NextFunction){
  const token=readCookie(req,adminSessionCookieName);
  if(!token||!jwtSecret)return res.status(401).json({message:'Admin authentication required'});
  try{
    const payload=jwt.verify(token,jwtSecret,{algorithms:['HS256'],issuer:'myapp-admin',audience:'admin'});
    const roleValue=typeof payload==='string'?undefined:payload.role;
    const role:AdminRole=roleValue==='admin'||roleValue==='super_admin'?'super_admin':roleValue==='manager'||roleValue==='sub_admin'||roleValue==='operations'||roleValue==='support'?roleValue:undefined as never;
    if(typeof payload==='string'||!role||typeof payload.sub!=='string'||!payload.jti)return res.status(403).json({message:'Admin access required'});
    let session:AdminSession|undefined;
    try{
      const sessions=await adminSessionsCollection();
      session=await sessions.findOne({_id:payload.jti,revokedAt:{$exists:false},expiresAt:{$gt:new Date()}})||undefined;
    }catch{session=localAdminSessions.get(payload.jti)}
    if(!session)session=localAdminSessions.get(payload.jti);
    if(!session)return res.status(401).json({message:'Admin session expired'});
    const accounts=await readAdminAccounts(adminEmail&&adminPasswordHash?{email:adminEmail,passwordHash:adminPasswordHash,role:adminRole}:undefined);
    const account=accounts.find(item=>item.id===payload.sub);
    if(account&&!account.active)return res.status(403).json({message:'Admin account is inactive'});
    const effectiveRole=account?.role||role;
    const effectiveEmail=account?.email||(typeof payload.email==='string'?payload.email:adminEmail);
    const permissions=account?permissionsForAccount(account):permissionsForRole(effectiveRole);
    (req as AdminRequest).adminPrincipal={id:payload.sub,email:effectiveEmail,role:effectiveRole,permissions};
    return next();
  }catch(error){
    if(error instanceof jwt.TokenExpiredError)return res.status(401).json({message:'Admin session expired'});
    if(error instanceof jwt.JsonWebTokenError)return res.status(401).json({message:'Admin authentication required'});
    logServerError('Admin authentication',error);
    return res.status(503).json({message:'Admin authentication is temporarily unavailable'});
  }
}

function requirePermission(permission:AdminPermission){
  return (req:Request,res:Response,next:NextFunction)=>{
    const principal=(req as AdminRequest).adminPrincipal;
    if(!principal||!principal.permissions.includes(permission))return res.status(403).json({message:'You do not have permission for this action'});
    return next();
  };
}

function activityActor(req:Request){
  const principal=(req as AdminRequest).adminPrincipal;
  return principal||{id:'system',email:'system',role:'super_admin' as AdminRole};
}

async function mongoHealth(){
  const now=Date.now();
  if(healthSnapshot&&now-Date.parse(healthSnapshot.checkedAt)<30000)return healthSnapshot;
  if(!mongoUri){
    healthSnapshot={configured:false,connected:false,checkedAt:new Date().toISOString(),errorClass:'MONGODB_URI_MISSING'};
    return healthSnapshot;
  }
  if(!healthClient)healthClient=new MongoClient(mongoUri,{serverSelectionTimeoutMS:3000,connectTimeoutMS:3000,tls:true,tlsAllowInvalidCertificates:false});
  try{
    await healthClient.connect();
    await healthClient.db().command({ping:1});
    healthSnapshot={configured:true,connected:true,checkedAt:new Date().toISOString()};
  }catch(error){
    try{await healthClient.close()}catch{}
    healthClient=undefined;
    healthSnapshot={configured:true,connected:false,checkedAt:new Date().toISOString(),errorClass:error instanceof Error?error.name:'MongoConnectionError'};
  }
  return healthSnapshot;
}
app.get('/api/health',async(_,res)=>{
  const database=await mongoHealth();
  return res.status(database.connected?200:503).json({ok:database.connected,service:'allvia-api',database:{provider:'mongodb',configured:database.configured,connected:database.connected},fallback:'Local JSON fallback may serve development data while MongoDB is unavailable.',checkedAt:database.checkedAt,...(database.errorClass?{errorClass:database.errorClass}:{})});
});
app.get('/api/service-area',async(_,res)=>{try{const serviceArea=await readServiceArea();return res.json({success:true,serviceArea})}catch(error){logServerError('Service area read',error);return res.status(500).json({message:'Service area could not be loaded'})}});
app.use('/api/admin',adminStateChangeCsrf);
app.get('/api/admin/customers',requireAdmin,requirePermission('customers:read'),async(req,res)=>{try{const query=typeof req.query.q==='string'?req.query.q.trim().toLowerCase():'';const customers=buildCustomerRecords(await readBookings(),await readCustomerProfiles()).filter(customer=>!query||[customer.name,customer.phone,customer.email,...customer.services].join(' ').toLowerCase().includes(query));return res.json({success:true,customers})}catch(error){logServerError('Customers read',error);return res.status(500).json({message:'Customers could not be loaded'})}});
app.get('/api/admin/customers/:key',requireAdmin,requirePermission('customers:read'),async(req,res)=>{try{const customer=buildCustomerRecords(await readBookings(),await readCustomerProfiles()).find(item=>item.id===req.params.key);if(!customer)return res.status(404).json({message:'Customer not found'});return res.json({success:true,customer})}catch(error){logServerError('Customer profile read',error);return res.status(500).json({message:'Customer profile could not be loaded'})}});
app.put('/api/admin/customers/:key',requireAdmin,requirePermission('customers:write'),async(req,res)=>{try{const saved=await saveCustomerProfile(String(req.params.key),req.body||{});const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'customer.updated',entity:'customer',entityId:String(req.params.key),details:'Customer profile notes or tags updated'});return res.json({success:true,profile:saved})}catch(error){logServerError('Customer profile save',error);return res.status(500).json({message:'Customer profile could not be saved'})}});
app.get('/api/admin/tickets',requireAdmin,requirePermission('support:read'),async(_,res)=>{try{return res.json({success:true,tickets:await readSupportTickets()})}catch(error){logServerError('Support tickets read',error);return res.status(500).json({message:'Support tickets could not be loaded'})}});
app.post('/api/admin/tickets',requireAdmin,requirePermission('support:write'),async(req,res)=>{try{if(!isPlainRecord(req.body)||!cleanText(req.body.subject,180)||!cleanText(req.body.description,2000))return res.status(400).json({message:'Subject and description are required'});const ticket=await createSupportTicket(req.body);const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'ticket.created',entity:'support-ticket',entityId:ticket.id,details:ticket.subject});return res.status(201).json({success:true,ticket})}catch(error){logServerError('Support ticket create',error);return res.status(500).json({message:'Support ticket could not be created'})}});
app.patch('/api/admin/tickets/:id',requireAdmin,requirePermission('support:write'),async(req,res)=>{try{const ticket=await updateSupportTicket(String(req.params.id),req.body||{});if(!ticket)return res.status(404).json({message:'Support ticket not found'});const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'ticket.updated',entity:'support-ticket',entityId:ticket.id,details:`${ticket.status} · ${ticket.priority}`});return res.json({success:true,ticket})}catch(error){logServerError('Support ticket update',error);return res.status(500).json({message:'Support ticket could not be updated'})}});
app.get('/api/admin/invoices',requireAdmin,requirePermission('invoices:read'),async(_,res)=>{try{return res.json({success:true,invoices:buildInvoices(await readBookings(),await readInvoices())})}catch(error){logServerError('Invoices read',error);return res.status(500).json({message:'Invoices could not be loaded'})}});
app.patch('/api/admin/invoices/:id',requireAdmin,requirePermission('invoices:write'),async(req,res)=>{try{const status=req.body?.status as InvoiceStatus;if(!['Draft','Issued','Paid','Refunded','Void'].includes(status))return res.status(400).json({message:'Valid invoice status is required'});const invoice=await updateInvoice(String(req.params.id),status);if(!invoice)return res.status(404).json({message:'Invoice not found'});const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'invoice.updated',entity:'invoice',entityId:invoice.id,details:`Invoice status changed to ${invoice.status}`});return res.json({success:true,invoice})}catch(error){logServerError('Invoice update',error);return res.status(500).json({message:'Invoice could not be updated'})}});
app.get('/api/admin/notifications',requireAdmin,requirePermission('dashboard:read'),async(req,res)=>{try{const sinceValue=typeof req.query.since==='string'?Date.parse(req.query.since):NaN;const since=Number.isFinite(sinceValue)?sinceValue:Date.now()-60000;const bookings=(await readBookings()).filter(booking=>Date.parse(booking.createdAt)>since).slice(0,20);return res.json({success:true,notifications:bookings.map(booking=>({id:`booking-${booking.id}`,type:'new_booking',title:'New booking received',message:`${booking.customerName} · ${booking.service}`,bookingId:booking.id,createdAt:booking.createdAt}))})}catch(error){logServerError('Notifications read',error);return res.status(500).json({message:'Notifications could not be loaded'})}});
app.get('/api/admin/activity',requireAdmin,requirePermission('dashboard:read'),async(_,res)=>{try{return res.json({success:true,activity:await readActivityLogs()})}catch(error){logServerError('Activity read',error);return res.status(500).json({message:'Activity log could not be loaded'})}});
app.get('/api/admin/login-history',requireAdmin,requirePermission('security:manage'),async(_,res)=>{try{return res.json({success:true,history:await readLoginHistory()})}catch(error){logServerError('Login history read',error);return res.status(500).json({message:'Login history could not be loaded'})}});
app.get('/api/admin/team',requireAdmin,requirePermission('team:manage'),async(_,res)=>{try{return res.json({success:true,accounts:(await readAdminAccounts({email:adminEmail,passwordHash:adminPasswordHash,role:adminRole})).map(account=>({id:account.id,email:account.email,name:account.name,role:account.role,roleLabel:ADMIN_ROLE_LABELS[account.role],permissions:permissionsForAccount(account),active:account.active,createdAt:account.createdAt,lastLoginAt:account.lastLoginAt}))})}catch(error){logServerError('Admin team read',error);return res.status(500).json({message:'Admin team could not be loaded'})}});
app.post('/api/admin/team',requireAdmin,requirePermission('team:manage'),async(req,res)=>{try{const email=cleanText(req.body?.email,160).toLowerCase();const name=cleanText(req.body?.name,100);const password=typeof req.body?.password==='string'?req.body.password:'';const roleValue=cleanText(req.body?.role,30);const validRoles=['super_admin','manager','sub_admin','operations','support'] as const;const role=validRoles.includes(roleValue as typeof validRoles[number])?roleValue as AdminRole:undefined;const permissions=role==='sub_admin'?safeAdminPermissions(req.body?.permissions):[];if(!/^\S+@\S+\.\S+$/.test(email)||name.length<2||password.length<8||!role)return res.status(400).json({message:'Valid name, email, role and 8-character password are required'});if(role==='sub_admin'&&!permissions.length)return res.status(400).json({message:'Select at least one permission for a sub-admin'});if((await readAdminAccounts({email:adminEmail,passwordHash:adminPasswordHash,role:adminRole})).some(account=>account.email===email))return res.status(409).json({message:'An admin with this email already exists'});const account=await createAdminAccount({email,name,password,role,permissions});const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'admin.created',entity:'admin-user',entityId:account.id,details:`${account.email} · ${account.role}`});return res.status(201).json({success:true,account:{id:account.id,email:account.email,name:account.name,role:account.role,permissions:permissionsForAccount(account),active:account.active}})}catch(error){logServerError('Admin team create',error);return res.status(500).json({message:'Admin user could not be created'})}});
app.patch('/api/admin/team/:id',requireAdmin,requirePermission('team:manage'),async(req,res)=>{try{const input=req.body||{};const update:Parameters<typeof updateAdminAccount>[1]={};if(typeof input.name==='string')update.name=cleanText(input.name,100);if(['super_admin','manager','sub_admin','operations','support'].includes(input.role))update.role=input.role;if(Array.isArray(input.permissions))update.permissions=safeAdminPermissions(input.permissions);if(typeof input.active==='boolean')update.active=input.active;if(typeof input.password==='string'&&input.password.length>=8)update.passwordHash=await bcrypt.hash(input.password,12);const account=await updateAdminAccount(String(req.params.id),update);if(!account)return res.status(404).json({message:'Admin user not found'});const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'admin.updated',entity:'admin-user',entityId:account.id,details:`${account.email} · ${account.role}`});return res.json({success:true,account:{id:account.id,email:account.email,name:account.name,role:account.role,permissions:permissionsForAccount(account),active:account.active}})}catch(error){logServerError('Admin team update',error);return res.status(500).json({message:'Admin user could not be updated'})}});
app.get('/api/admin/security/2fa',requireAdmin,requirePermission('security:manage'),async(_,res)=>{const security=await readAdminSecurity();return res.json({success:true,enabled:security.twoFactorEnabled})});
app.post('/api/admin/security/2fa/setup',requireAdmin,requirePermission('security:manage'),async(req,res)=>{const principal=activityActor(req);return res.json({success:true,...createTwoFactorSetup(principal.email)})});
app.post('/api/admin/security/2fa/verify',requireAdmin,requirePermission('security:manage'),async(req,res)=>{const secret=cleanText(req.body?.secret,64);const code=cleanText(req.body?.code,12);if(!secret||!/^\d{6}$/.test(code)||!verifyTwoFactorCode(secret,code))return res.status(400).json({message:'Invalid authenticator code'});const security:AdminSecurity={id:'primary',twoFactorEnabled:true,twoFactorSecret:secret,updatedAt:new Date().toISOString()};await saveAdminSecurity(security);const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'security.2fa_enabled',entity:'security',details:'Two-factor authentication enabled'});return res.json({success:true,enabled:true})});
app.delete('/api/admin/security/2fa',requireAdmin,requirePermission('security:manage'),async(req,res)=>{await saveAdminSecurity({id:'primary',twoFactorEnabled:false,updatedAt:new Date().toISOString()});const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'security.2fa_disabled',entity:'security',details:'Two-factor authentication disabled'});return res.json({success:true,enabled:false})});
app.get('/api/admin/seo/diagnostics',requireAdmin,requirePermission('seo:read'),async(_,res)=>{try{return res.json({success:true,...await seoDiagnostics()})}catch(error){logServerError('SEO diagnostics read',error);return res.status(500).json({message:'SEO diagnostics could not be loaded'})}});
app.get('/api/admin/seo/control',requireAdmin,requirePermission('seo:read'),async(_,res)=>res.json({success:true,control:await readSeoControl()}));
app.put('/api/admin/seo/redirects',requireAdmin,requirePermission('seo:write'),async(req,res)=>{try{const redirects=Array.isArray(req.body?.redirects)?req.body.redirects.map((item:Record<string,unknown>)=>({id:cleanText(item.id,100)||`redirect-${Date.now()}-${Math.random().toString(36).slice(2,6)}`,from:cleanText(item.from,240),to:cleanText(item.to,240),status:Number(item.status)===302?302:301,active:item.active!==false,updatedAt:new Date().toISOString()})).filter((item:{from:string;to:string})=>item.from.startsWith('/')&&item.to.startsWith('/')):[];const control=await saveSeoControl({id:'global',redirects,updatedAt:new Date().toISOString()});const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'seo.redirects_updated',entity:'seo',details:`${redirects.length} redirects`});return res.json({success:true,control})}catch(error){logServerError('SEO redirects save',error);return res.status(500).json({message:'Redirects could not be saved'})}});
app.post('/api/admin/seo/bulk',requireAdmin,requirePermission('seo:write'),async(req,res)=>{try{const type=req.body?.type as 'category'|'city'|'service'|'locality'|'service-locality';const ids=Array.isArray(req.body?.ids)?req.body.ids.map((id:unknown)=>String(id)).slice(0,500):[];const fields=req.body?.fields as Record<string,unknown>;if(!['category','city','service','locality','service-locality'].includes(type)||!ids.length||!isPlainRecord(fields))return res.status(400).json({message:'SEO bulk payload is invalid'});const allowed=['title','metaDescription','h1','canonical','published','indexable'];const safeFields=Object.fromEntries(Object.entries(fields).filter(([key])=>allowed.includes(key)));const seo=await bulkUpdateSeo({type,ids,fields:safeFields});const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'seo.bulk_updated',entity:'seo',details:`${type} · ${ids.length} pages`});return res.json({success:true,seo})}catch(error){logServerError('SEO bulk save',error);return res.status(500).json({message:'SEO bulk update could not be completed'})}});
app.get('/api/admin/settings',requireAdmin,requirePermission('settings:read'),async(_,res)=>{try{return res.json({success:true,settings:await readAppSettings()})}catch(error){logServerError('Admin settings read',error);return res.status(500).json({message:'Settings could not be loaded'})}});
app.put('/api/admin/settings',requireAdmin,requirePermission('settings:write'),async(req,res)=>{try{const value=req.body?.settings as Partial<AppSettings>;if(!value||typeof value!=='object')return res.status(400).json({message:'Settings payload is required'});const settings=await saveAppSettings(value);const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'settings.updated',entity:'settings',entityId:'general',details:'Workspace settings updated'});return res.json({success:true,settings})}catch(error){logServerError('Admin settings save',error);return res.status(500).json({message:'Settings could not be saved'})}});
app.get('/api/location/search',async(req:Request,res:Response)=>{
  const query=typeof req.query.q==='string'?req.query.q.trim():'';
  if(query.length<2)return res.json({success:true,places:[]});
  try{
    const queries=[query,...(!/india|jaipur|rajasthan/i.test(query)?[`${query}, Jaipur, Rajasthan, India`]:[])];
    let results:Array<{display_name?:string;lat?:string;lon?:string;address?:Record<string,string>}> = [];
    for(const value of queries){
      const response=await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&countrycodes=in&limit=5&q=${encodeURIComponent(value)}`,{headers:{'User-Agent':'Allvia location search/1.0','Accept-Language':'en-IN,en'}});
      if(!response.ok)continue;
      const data=await response.json() as Array<{display_name?:string;lat?:string;lon?:string;address?:Record<string,string>}>;
      results=[...results,...data];
      if(results.length>=5)break;
    }
    const seen=new Set<string>();
    const places=results.map(item=>{
      const address=item.address||{};
      const area=address.suburb||address.neighbourhood||address.quarter||address.city_district||address.residential||address.road||item.display_name?.split(',')[0]||'Location';
      const city=address.city||address.town||address.village||address.municipality||address.county||address.state_district||'India';
      const state=address.state||'Rajasthan';
      const pincode=address.postcode?.match(/\d{6}/)?.[0]||'';
      const country=address.country||'India';
      const label=[area,city,[state,pincode].filter(Boolean).join(' '),country].filter(Boolean).join(' - ');
      return {area,city,state,pincode,country,label,lat:Number(item.lat),lon:Number(item.lon)};
    }).filter(place=>Number.isFinite(place.lat)&&Number.isFinite(place.lon)).filter(place=>{const key=`${place.label}|${place.lat.toFixed(4)}|${place.lon.toFixed(4)}`;if(seen.has(key))return false;seen.add(key);return true}).slice(0,5);
    return res.json({success:true,places});
  }catch(error){logServerError('Location search',error);return res.status(502).json({message:'Location search is temporarily unavailable',places:[]});}
});
app.get('/api/location/reverse',async(req:Request,res:Response)=>{
  const lat=Number(req.query.lat);
  const lon=Number(req.query.lon);
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat<-90||lat>90||lon<-180||lon>180)return res.status(400).json({message:'Valid latitude and longitude are required'});
  try{
    const response=await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&zoom=18&addressdetails=1`,{headers:{'User-Agent':'Allvia location service/1.0','Accept-Language':'en-IN,en'}});
    const payload=await response.json() as {display_name?:string;address?:Record<string,string>};
    if(!response.ok||!payload.address)return res.status(404).json({message:'Location could not be resolved'});
    const address=payload.address;
    const area=address.suburb||address.neighbourhood||address.quarter||address.city_district||address.residential||address.hamlet||address.road||payload.display_name?.split(',')[0]||'Current location';
    const city=address.city||address.town||address.village||address.municipality||address.county||address.state_district||'Your city';
    const state=address.state||'Rajasthan';
    const pincode=address.postcode?.match(/\d{6}/)?.[0]||'';
    const country=address.country||'India';
    const stateLine=[state,pincode].filter(Boolean).join(' ');
    const label=[area,city,stateLine,country].filter(Boolean).join(' - ');
    return res.json({success:true,location:{state,city,area,pincode,country,label,lat,lon}});
  }catch(error){logServerError('OpenStreetMap reverse geocoding',error);return res.status(502).json({message:'Location provider is temporarily unavailable'});}
});
app.get('/api/services',(_,res)=>res.json({services:['Home services','Salon at home','Hire a driver']}));
app.get('/api/service-catalog',async(_,res)=>{try{return res.json({success:true,services:activeServiceCatalog(await readServiceCatalog())})}catch(error){logServerError('Service catalog read',error);return res.status(500).json({message:'Service catalog could not be loaded'})}});
app.get('/api/seo',async(_,res)=>{try{return res.json({success:true,...publicSeoStore(await readSeoStore())})}catch(error){logServerError('SEO read',error);return res.status(500).json({message:'SEO data could not be loaded'})}});
app.get('/api/blogs',async(_,res)=>{try{return res.json({success:true,posts:publicBlogs(await readBlogs()).filter(post=>post.indexable)})}catch(error){logServerError('Blog read',error);return res.status(500).json({message:'Blog posts could not be loaded'})}});
app.get('/api/blogs/:slug',async(req,res)=>{try{const slug=typeof req.params.slug==='string'?req.params.slug:req.params.slug[0];const post=publicBlogs(await readBlogs()).find(item=>item.slug===slug);if(!post)return res.status(404).json({message:'Blog post not found'});return res.json({success:true,post})}catch(error){logServerError('Blog detail',error);return res.status(500).json({message:'Blog post could not be loaded'})}});
app.get('/api/content/home',async(_,res)=>{try{return res.json({success:true,content:await readHomeContent()})}catch(error){logServerError('Content read',error);return res.status(500).json({message:'Content could not be loaded'})}});
app.put('/api/admin/content/home',requireAdmin,requirePermission('content:write'),async(req,res)=>{try{if(!isPlainRecord(req.body)||Object.keys(req.body).length===0)return res.status(400).json({message:'Content payload is required'});const content=await writeHomeContent(req.body);const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'content.updated',entity:'site-content',entityId:'home',details:'Homepage content updated'});return res.json({success:true,content})}catch(error){logServerError('Content save',error);return res.status(500).json({message:'Content could not be saved'})}});
app.get('/api/admin/catalog',requireAdmin,requirePermission('catalog:read'),async(_,res)=>{try{const [catalog,bookings]=await Promise.all([readCatalog(),readBookings()]);const counts=new Map<string,number>();bookings.forEach(booking=>counts.set(booking.service,(counts.get(booking.service)||0)+1));return res.json({success:true,catalog:catalog.map(row=>({...row,bookings:String(counts.get(row.service)||0)}))})}catch(error){logServerError('Catalog read',error);return res.status(500).json({message:'Catalog could not be loaded'})}});
app.put('/api/admin/catalog',requireAdmin,requirePermission('catalog:write'),async(req,res)=>{try{const rows=req.body?.catalog as CatalogRow[];if(!Array.isArray(rows))return res.status(400).json({message:'Catalog array is required'});const catalog=await saveCatalog(rows);const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'catalog.updated',entity:'catalog',details:`${rows.length} catalogue rows updated`});return res.json({success:true,catalog})}catch(error){logServerError('Catalog save',error);return res.status(500).json({message:'Catalog could not be saved'})}});
app.get('/api/admin/service-catalog',requireAdmin,requirePermission('catalog:read'),async(_,res)=>{try{return res.json({success:true,services:await readServiceCatalog()})}catch(error){logServerError('Admin service catalog read',error);return res.status(500).json({message:'Service catalog could not be loaded'})}});
app.put('/api/admin/service-catalog',requireAdmin,requirePermission('catalog:write'),async(req,res)=>{try{const rows=req.body?.services as ServiceCatalogItem[];if(!Array.isArray(rows))return res.status(400).json({message:'Service catalog array is required'});const services=await saveServiceCatalog(rows);const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'service_catalog.updated',entity:'service-catalog',details:`${rows.length} services updated`});return res.json({success:true,services})}catch(error){logServerError('Admin service catalog save',error);return res.status(500).json({message:'Service catalog could not be saved'})}});
app.get('/api/admin/service-area',requireAdmin,requirePermission('locations:write'),async(_,res)=>{try{return res.json({success:true,serviceArea:await readServiceArea()})}catch(error){logServerError('Admin service area read',error);return res.status(500).json({message:'Service area could not be loaded'})}});
app.put('/api/admin/service-area',requireAdmin,requirePermission('locations:write'),async(req,res)=>{try{const value=req.body?.serviceArea as Partial<ServiceAreaConfig>;if(!value||typeof value!=='object')return res.status(400).json({message:'Service area payload is required'});const serviceArea=await saveServiceArea(value);const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'service_area.updated',entity:'service-area',entityId:'jaipur',details:'Coverage PINs or availability updated'});return res.json({success:true,serviceArea})}catch(error){logServerError('Admin service area save',error);return res.status(500).json({message:'Service area could not be saved'})}});
app.get('/api/admin/seo',requireAdmin,requirePermission('seo:read'),async(_,res)=>{try{return res.json({success:true,seo:await readSeoStore()})}catch(error){logServerError('Admin SEO read',error);return res.status(500).json({message:'SEO data could not be loaded'})}});
app.put('/api/admin/seo',requireAdmin,requirePermission('seo:write'),async(req,res)=>{try{const value=req.body?.seo as Partial<SeoStore>;if(!value||typeof value!=='object')return res.status(400).json({message:'SEO payload is required'});const seo=await saveSeoStore(value);const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'seo.updated',entity:'seo',details:'SEO centre content updated'});return res.json({success:true,seo})}catch(error){logServerError('Admin SEO save',error);return res.status(500).json({message:'SEO data could not be saved'})}});
app.get('/api/admin/blogs',requireAdmin,requirePermission('seo:write'),async(_,res)=>{try{return res.json({success:true,posts:await readBlogs()})}catch(error){logServerError('Admin blog read',error);return res.status(500).json({message:'Blog posts could not be loaded'})}});
app.put('/api/admin/blogs',requireAdmin,requirePermission('seo:write'),async(req,res)=>{try{const posts=req.body?.posts as BlogPost[];if(!Array.isArray(posts))return res.status(400).json({message:'Blog posts array is required'});const savedPosts=await saveBlogs(posts);const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'blogs.updated',entity:'blog',details:`${posts.length} posts updated`});return res.json({success:true,posts:savedPosts})}catch(error){logServerError('Admin blog save',error);return res.status(500).json({message:'Blog posts could not be saved'})}});

app.post('/api/auth/login',async(req:Request,res:Response)=>{
  res.setHeader('Cache-Control','no-store');
  const identity=cleanText(req.body?.identity,160).toLowerCase();
  const password=typeof req.body?.password==='string'?req.body.password.slice(0,200):'';
  if(!identity||!password) return res.status(400).json({message:'Email/mobile and password are required'});
  if(password.length<8) return res.status(400).json({message:'Invalid credentials'});
  try{
    const users=await usersCollection();
    const user=await users.findOne({$or:[{email:identity},{phone:identity}]});
    if(!user||!(await bcrypt.compare(password,user.passwordHash))) return res.status(401).json({message:'Invalid credentials'});
    return res.json({success:true,token:safeToken(user),user:{id:user._id?.toString(),name:user.name,email:user.email,phone:user.phone,role:user.role||'customer'}});
  }catch(error){logServerError('Customer login',error);return res.status(503).json({message:'Login service is temporarily unavailable'});}
});

app.post('/api/admin/auth/login',async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const email=cleanText(req.body?.email,160).toLowerCase();
  const password=typeof req.body?.password==='string'?req.body.password.slice(0,200):'';
  if(!email||!password)return res.status(400).json({message:'Email and password are required'});
  const account=await findAdminAccount(email,adminEmail&&adminPasswordHash?{email:adminEmail,passwordHash:adminPasswordHash,role:adminRole}:undefined);
  if(!account||!(await bcrypt.compare(password,account.passwordHash))){await recordLoginEvent({email,success:false,reason:'invalid_credentials',ip:req.ip,userAgent:req.get('user-agent')||undefined});return res.status(401).json({message:'Invalid admin credentials'});}
  const security=await readAdminSecurity();
  const twoFactorCode=cleanText(req.body?.twoFactorCode,12);
  if(security.twoFactorEnabled&&(!security.twoFactorSecret||!/^\d{6}$/.test(twoFactorCode)||!verifyTwoFactorCode(security.twoFactorSecret,twoFactorCode))){await recordLoginEvent({email,role:account.role,success:false,reason:'two_factor_required_or_invalid',ip:req.ip,userAgent:req.get('user-agent')||undefined});return res.status(401).json({code:'TWO_FACTOR_REQUIRED',message:'Enter the 6-digit authenticator code'});}
  try{
    const sessionToken=adminToken(account);
    const now=new Date();
    const sessionRecord:AdminSession={_id:sessionToken.jti,email:account.email,role:account.role,createdAt:now,expiresAt:new Date(now.getTime()+adminSessionMaxAge*1000)};
    try{const sessions=await adminSessionsCollection();await sessions.insertOne(sessionRecord)}catch{localAdminSessions.set(sessionToken.jti,sessionRecord)}
    setAdminSessionCookies(res,sessionToken.token);
    await recordLoginEvent({email:account.email,role:account.role,success:true,ip:req.ip,userAgent:req.get('user-agent')||undefined});
    return res.json({success:true,user:{email:account.email,name:account.name,role:account.role,roleLabel:ADMIN_ROLE_LABELS[account.role]}});
  }catch(error){logServerError('Admin session creation',error);return res.status(503).json({message:'Admin login is temporarily unavailable'});}
});

app.get('/api/admin/auth/session',requireAdmin,async(_,res)=>{
  res.setHeader('Cache-Control','no-store');
  const principal=( _ as AdminRequest).adminPrincipal||activityActor(_);const security=await readAdminSecurity();
  return res.json({success:true,user:{email:principal.email,role:principal.role,roleLabel:ADMIN_ROLE_LABELS[principal.role],permissions:'permissions' in principal?principal.permissions:permissionsForRole(principal.role)},security:{twoFactorEnabled:security.twoFactorEnabled},expiresIn:adminSessionMaxAge});
});

app.post('/api/admin/auth/logout',async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  try{
    const token=readCookie(req,adminSessionCookieName);
    if(token&&jwtSecret){
      const payload=jwt.verify(token,jwtSecret,{algorithms:['HS256'],issuer:'myapp-admin',audience:'admin',ignoreExpiration:true});
      if(typeof payload!=='string'&&typeof payload.jti==='string'){
        try{const sessions=await adminSessionsCollection();await sessions.updateOne({_id:payload.jti},{$set:{revokedAt:new Date()}})}catch{const session=localAdminSessions.get(payload.jti);if(session)localAdminSessions.set(payload.jti,{...session,revokedAt:new Date()})}
      }
    }
    clearAdminSessionCookies(res);
    return res.json({success:true});
  }catch(error){
    if(error instanceof jwt.JsonWebTokenError){
      clearAdminSessionCookies(res);
      return res.json({success:true});
    }
    logServerError('Admin logout',error);
    clearAdminSessionCookies(res);
    return res.status(503).json({message:'Logout could not be completed'});
  }
});

app.post('/api/bookings',async(req,res)=>{
  try{
    const body=req.body;
    if(!isPlainRecord(body))return res.status(400).json({message:'Booking payload is required'});
    const customerName=cleanText(body.customerName,100);
    const phone=cleanText(body.phone,20);
    const service=cleanText(body.service,160);
    const area=cleanText(body.area,160);
    const city=cleanText(body.city,120);
    const scheduledAt=cleanText(body.scheduledAt,40)||new Date().toISOString();
    const amount=body.amount===undefined?0:Number(body.amount);
    if(customerName.length<2)return res.status(400).json({message:'Name is required'});
    if(!/^\+?[0-9\s-]{10,15}$/.test(phone))return res.status(400).json({message:'Valid phone number is required'});
    if(!service)return res.status(400).json({message:'Service is required'});
    if(!validFiniteAmount(amount))return res.status(400).json({message:'A valid amount is required'});
    if(body.serviceAddress!==undefined&&!isValidServiceAddress(body.serviceAddress))return res.status(400).json({message:'A complete service address is required'});
    const booking=await createBooking({customerName,phone,service,area,city,scheduledAt,amount,serviceAddress:normalizeServiceAddress(body.serviceAddress)});
    return res.status(201).json({success:true,booking});
  }catch(error){logServerError('Booking create',error);return res.status(500).json({message:'Booking could not be created'});
  }
});
app.post('/api/orders',async(req,res)=>{try{const body=req.body||{};const items=Array.isArray(body.items)?body.items.filter((item:unknown)=>item&&typeof item==='object'):[];if(typeof body.customerName!=='string'||body.customerName.trim().length<2)return res.status(400).json({message:'Name is required'});if(typeof body.phone!=='string'||!/^[+]?\d[\d\s-]{9,14}$/.test(body.phone.trim()))return res.status(400).json({message:'Valid phone number is required'});if(!items.length)return res.status(400).json({message:'Add at least one plan to the cart'});if(typeof body.scheduledDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(body.scheduledDate)||body.scheduledDate<localDateString())return res.status(400).json({message:'Choose today or a future service date'});if(typeof body.timeSlot!=='string'||!BOOKING_SLOT_VALUES.has(body.timeSlot))return res.status(400).json({message:'Choose a valid one-hour slot between 7 AM and 9 PM'});const selectedSlot=BOOKING_SLOTS.find(slot=>slot.value===body.timeSlot)!;const amount=items.reduce((total:number,item:any)=>total+Number(item.amount||0)*Math.max(1,Number(item.quantity||1)),0);const booking=await createBooking({...body,scheduledAt:typeof body.scheduledAt==='string'?body.scheduledAt:new Date(`${body.scheduledDate}T${selectedSlot.start}:00`).toISOString(),slotStart:selectedSlot.start,slotEnd:selectedSlot.end,service:String(body.service||items[0].service||'Allvia service order'),amount,items});return res.status(201).json({success:true,order:booking,booking})}catch(error){logServerError('Order create',error);return res.status(500).json({message:'Order could not be created'})}});
app.get('/api/bookings',requireAdmin,requirePermission('bookings:read'),async(_,res)=>{try{return res.json({success:true,bookings:await readBookings()})}catch(error){logServerError('Bookings read',error);return res.status(500).json({message:'Bookings could not be loaded'})}});
app.patch('/api/admin/bookings/:id',requireAdmin,requirePermission('bookings:update'),async(req,res)=>{try{const status=req.body?.status as BookingStatus;const bookingId=typeof req.params.id==='string'?req.params.id:req.params.id[0];if(!['Pending','Confirmed','Completed','Cancelled'].includes(status))return res.status(400).json({message:'Valid booking status is required'});const booking=await updateBookingStatus(bookingId,status);if(!booking)return res.status(404).json({message:'Booking not found'});const actor=activityActor(req);await recordActivity({actorId:actor.id,actorEmail:actor.email,actorRole:actor.role,action:'booking.status_updated',entity:'booking',entityId:booking.id,details:`Status changed to ${booking.status}`});return res.json({success:true,booking})}catch(error){logServerError('Booking status',error);return res.status(500).json({message:'Booking status could not be updated'})}});
app.get('/api/admin/dashboard',requireAdmin,requirePermission('dashboard:read'),async(_,res)=>{try{return res.json({success:true,...await dashboardSnapshot()})}catch(error){logServerError('Dashboard read',error);return res.status(500).json({message:'Dashboard could not be loaded'})}});
app.post('/api/analytics/events',async(req,res)=>{try{if(!isPlainRecord(req.body))return res.status(400).json({message:'Analytics event payload is required'});const type=cleanText(req.body.type,40);const allowedTypes=new Set(['page_view','service_click','search','booking_started','booking_success','view_all_services']);if(!allowedTypes.has(type))return res.status(400).json({message:'Invalid analytics event type'});const event=await trackEvent({type:type as 'page_view'|'service_click'|'search'|'booking_started'|'booking_success'|'view_all_services',visitorId:cleanText(req.body.visitorId,120),path:cleanText(req.body.path,300)||'/',service:cleanText(req.body.service,160)||undefined});return res.status(201).json({success:true,eventId:event.id})}catch(error){logServerError('Analytics event',error);return res.status(500).json({message:'Analytics event could not be saved'})}});
app.get('/api/admin/analytics',requireAdmin,requirePermission('analytics:read'),async(_,res)=>{try{return res.json({success:true,...await analyticsSnapshot()})}catch(error){logServerError('Analytics read',error);return res.status(500).json({message:'Analytics could not be loaded'})}});
app.use((error:unknown,_req:Request,res:Response,next:NextFunction)=>{
  if(res.headersSent)return next(error);
  if(isPlainRecord(error)&&error.type==='entity.too.large')return res.status(413).json({message:'Request body is too large'});
  if(error instanceof SyntaxError)return res.status(400).json({message:'Malformed JSON body'});
  logServerError('Unhandled API error',error);
  return res.status(500).json({message:'Internal server error'});
});
app.listen(port,()=>console.log(`Allvia API running on port ${port}`));
