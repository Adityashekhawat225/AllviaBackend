import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {readServiceCatalog, ServiceCatalogItem} from './service-catalog';
import {logServerError} from './server-log';

export type SeoFaq={question:string;answer:string};
export type SeoKeywordMap={primary:string[];secondary:string[];longTail:string[];intent:string[]};
export type SeoConfig={
  websiteName:string;
  brandName:string;
  logoUrl:string;
  brandDescription:string;
  socialProfiles:string[];
  siteUrl:string;
  defaultTitle:string;
  defaultDescription:string;
  defaultOgImage:string;
};
export type SeoCategory={
  id:string;
  name:string;
  slug:string;
  catalogCategory:string;
  title:string;
  metaDescription:string;
  h1:string;
  intro:string;
  published:boolean;
  indexable:boolean;
  canonical?:string;
  ogImage?:string;
  keywords:SeoKeywordMap;
};
export type SeoCity={
  id:string;
  countrySlug:string;
  countryName:string;
  stateSlug:string;
  stateName:string;
  citySlug:string;
  cityName:string;
  title:string;
  metaDescription:string;
  h1:string;
  intro:string;
  published:boolean;
  indexable:boolean;
  canonical?:string;
  ogImage?:string;
};
export type SeoLocality={
  id:string;
  citySlug:string;
  slug:string;
  name:string;
  title:string;
  metaDescription:string;
  h1:string;
  intro:string;
  coverageStatus:'pending'|'verified';
  published:boolean;
  indexable:boolean;
  nearbyLocalities:string[];
  pincodes:string[];
  availableServiceIds:string[];
  postalVerificationStatus:'verified'|'conflicting'|'unverified';
  postalSources:string[];
  verificationNote:string;
  canonical?:string;
  ogImage?:string;
};
export type SeoService={
  id:string;
  serviceId:string;
  slug:string;
  title:string;
  metaDescription:string;
  h1:string;
  intro:string;
  published:boolean;
  indexable:boolean;
  canonical?:string;
  ogImage?:string;
  faqs:SeoFaq[];
  keywords:SeoKeywordMap;
};
export type SeoServiceLocality={
  id:string;
  citySlug:string;
  localitySlug:string;
  serviceId:string;
  serviceSlug:string;
  title:string;
  metaDescription:string;
  h1:string;
  intro:string;
  published:boolean;
  indexable:boolean;
  canonical?:string;
  ogImage?:string;
  faqs:SeoFaq[];
  keywords:SeoKeywordMap;
};
export type SeoStore={config:SeoConfig;categories:SeoCategory[];cities:SeoCity[];localities:SeoLocality[];services:SeoService[];serviceLocalities:SeoServiceLocality[]};

const seoFile=path.resolve(process.cwd(),'data/seo.json');
let seoClient:MongoClient|undefined;
let mongoUnavailableUntil=0;

export function slugify(value:string){
  return value.toLowerCase().trim().replace(/&/g,'and').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
}

export const defaultSeoConfig:SeoConfig={
  websiteName:'Allvia',
  brandName:'Allvia',
  logoUrl:'',
  brandDescription:'At-home services for your home, beauty and everyday journeys.',
  socialProfiles:[],
  siteUrl:'http://localhost:3000',
  defaultTitle:'At-home services in Jaipur | Allvia',
  defaultDescription:'Explore appliance care, salon at home, cleaning, painting and driver services in Jaipur.',
  defaultOgImage:'/services/optimized/appliance-service-sheet-v2.png',
};

const jaipurLocalitySeeds:Array<[string,string[]]>=[
  ['Adarsh Nagar',['302004']],['Agra Road',['302031']],['Ajmer Road',['302006']],['Akhepura',['302013']],
  ['Ambabari',['302039']],['Amer',['302028']],['Anand Nagar',['302012']],['Arjun Nagar',['302015']],
  ['Ashok Nagar',['302001']],['Badi Chaupar',['302002']],['Bais Godam',['302006']],['Bajaj Nagar',['302015']],
  ['Bani Park',['302016']],['Bapu Nagar',['302015']],['Barkat Nagar',['302015']],['Bhankrota',['302026']],
  ['Brahmpuri',['302002']],['Brijlalpura',['302019']],['C-Scheme',['302001']],['Chaksu',['303901']],
  ['Chandpole',['302001']],['Chitrakoot',['302021']],['Civil Lines',['302006']],['Dadi Ka Phatak',['302013']],
  ['DCM',['302021']],['Dehar Ka Balaji',['302033']],['Durgapura',['302018']],['Gandhi Nagar',['302015']],
  ['Gopalpura',['302018']],['Govind Nagar',['302002']],['Gopalpura Bypass',['302018']],['Harmada',['302013']],
  ['Hasanpura',['302006']],['Hawa Mahal Area',['302002']],['Jagatpura',['302017','302025']],['Jaipur City',['302003']],
  ['Jaipur GPO',['302001']],['Jaipur Junction',['302006']],['Jamdoli',['302031']],['Janta Colony',['302004']],
  ['Jawahar Circle',['302017']],['Jawahar Nagar',['302004']],['Jhalana Doongri',['302004']],['Jhotwara',['302012']],
  ['Kalwar Road',['302012']],['Kanota',['303012']],['Khatipura',['302012']],['Kishanpole Bazar',['302002']],
  ['Krishna Nagar',['302004']],['Lal Kothi',['302015']],['Mahapura',['302026']],['Mahindra World City',['302037']],
  ['Malviya Nagar',['302017']],['Mansarovar',['302020']],['Moti Doongri',['302004']],['Murlipura',['302039']],
  ['Nangal Jaisa Bohra',['302040']],['Nirman Nagar',['302019']],['Panchyawala',['302034']],['Patrakar Colony',['302020']],
  ['Pratap Nagar',['302033']],['Purani Basti',['302001']],['Raja Park',['302004']],['Ramganj',['302003']],
  ['Sanganer',['302029']],['Saraswati Nagar',['302017']],['Secretariat Area',['302005']],['Shastri Nagar',['302016']],
  ['Shipra Path',['302020']],['Shyam Nagar',['302019']],['Sindhi Camp',['302001']],['Sindhi Colony',['302016']],
  ['Sitapura',['302022']],['Sodala',['302006']],['Subhash Chowk',['302002']],['Surajpol',['302003']],
  ['Tilak Nagar',['302004']],['Tonk Road',['302015']],['Transport Nagar',['302003']],['Tripolia Bazar',['302002']],
  ['Vaishali Nagar',['302021']],['Vidhyadhar Nagar',['302039']],['Vishwakarma Industrial Area (VKI)',['302013']],
  ['Vidyut Nagar',['302021']],
];

const categoryPresets:[string,string,string][]=[
  ['beauty-salon','Beauty & salon','Beauty and personal care'],
  ['home-services','Home services','Home care and maintenance'],
  ['appliance-repair','Appliances','Appliance repair and maintenance'],
  ['driver-services','Driver services','Driver hire and travel support'],
];

type ServiceSeoPreset={
  title:string;
  metaDescription:string;
  h1:string;
  intro:string;
  primary:string[];
  secondary:string[];
  longTail:string[];
};

const serviceSeoPresets:Record<string,ServiceSeoPreset>={
  'womens-salon':{
    title:"Women's Salon at Home in Jaipur",
    metaDescription:"Book a women's salon at home in Jaipur. Compare grooming plans, inclusions, durations and starting prices before you confirm with Allvia.",
    h1:"Women's Salon at Home in Jaipur",
    intro:"Compare at-home salon plans for hair, skin, waxing and grooming in Jaipur. Review inclusions, duration and starting prices before booking.",
    primary:["women's salon at home in Jaipur","salon for women in Jaipur"],
    secondary:["beauty services at home Jaipur","women's grooming service Jaipur"],
    longTail:["book women's salon at home Jaipur","women's salon near me in Jaipur"],
  },
  'mens-salon':{
    title:"Men's Salon at Home in Jaipur",
    metaDescription:"Book a men's salon at home in Jaipur. Compare hair, beard and grooming plans with clear inclusions and starting prices on Allvia.",
    h1:"Men's Salon at Home in Jaipur",
    intro:"Compare men's salon and grooming services at home in Jaipur. Review hair, beard and personal-care plan details before booking.",
    primary:["men's salon at home in Jaipur","men's grooming service Jaipur"],
    secondary:["hair and beard service at home Jaipur","salon for men in Jaipur"],
    longTail:["book men's salon at home Jaipur","men's salon near me in Jaipur"],
  },
  'home-cleaning':{
    title:'Home Cleaning Services in Jaipur',
    metaDescription:'Book home cleaning services in Jaipur. Compare cleaning plans, inclusions, durations and starting prices before confirming an Allvia visit.',
    h1:'Home Cleaning Services in Jaipur',
    intro:'Compare home cleaning plans in Jaipur for everyday upkeep and deep-cleaning needs. See inclusions, duration and starting prices before booking.',
    primary:['home cleaning services in Jaipur','home cleaning Jaipur'],
    secondary:['deep cleaning service Jaipur','professional home cleaning Jaipur'],
    longTail:['book home cleaning near me Jaipur','home deep cleaning at home Jaipur'],
  },
  'ac-repair':{
    title:'AC Service & Repair in Jaipur',
    metaDescription:'Book AC service and repair in Jaipur. Compare cleaning, repair, gas refill and installation plans with transparent starting prices on Allvia.',
    h1:'AC Service & Repair in Jaipur',
    intro:'Compare AC service, repair, gas refill and installation plans in Jaipur. Review what each plan includes and its starting price before booking.',
    primary:['AC service and repair in Jaipur','AC repair in Jaipur'],
    secondary:['AC service Jaipur','AC gas refill Jaipur'],
    longTail:['book AC service near me Jaipur','split AC repair at home Jaipur'],
  },
  refrigerator:{
    title:'Refrigerator Repair & Service in Jaipur',
    metaDescription:'Book refrigerator repair and service in Jaipur. Compare diagnosis, repair and installation plans with clear starting prices on Allvia.',
    h1:'Refrigerator Repair & Service in Jaipur',
    intro:'Compare refrigerator repair, maintenance and installation plans in Jaipur. Review child services, inclusions and starting prices before booking.',
    primary:['refrigerator repair in Jaipur','refrigerator service Jaipur'],
    secondary:['fridge repair at home Jaipur','refrigerator technician Jaipur'],
    longTail:['book refrigerator repair near me Jaipur','fridge service at home Jaipur'],
  },
  microwave:{
    title:'Microwave Repair & Service in Jaipur',
    metaDescription:'Book microwave repair and service in Jaipur. Compare inspection, repair and installation plans with clear starting prices on Allvia.',
    h1:'Microwave Repair & Service in Jaipur',
    intro:'Compare microwave repair, inspection and installation plans in Jaipur. See plan inclusions, duration and starting prices before booking.',
    primary:['microwave repair in Jaipur','microwave service Jaipur'],
    secondary:['microwave oven repair Jaipur','microwave technician Jaipur'],
    longTail:['book microwave repair near me Jaipur','microwave service at home Jaipur'],
  },
  'washing-machine':{
    title:'Washing Machine Repair & Service in Jaipur',
    metaDescription:'Book washing machine repair and service in Jaipur. Compare maintenance, repair, installation and uninstallation plans on Allvia.',
    h1:'Washing Machine Repair & Service in Jaipur',
    intro:'Compare washing machine service, repair, installation and uninstallation plans in Jaipur. Review inclusions, duration and starting prices before booking.',
    primary:['washing machine repair in Jaipur','washing machine service Jaipur'],
    secondary:['washing machine technician Jaipur','washer repair at home Jaipur'],
    longTail:['book washing machine repair near me Jaipur','washing machine service at home Jaipur'],
  },
  geyser:{
    title:'Geyser Repair & Service in Jaipur',
    metaDescription:'Book geyser repair and service in Jaipur. Compare heating, repair, installation and maintenance plans with starting prices on Allvia.',
    h1:'Geyser Repair & Service in Jaipur',
    intro:'Compare geyser repair, heating, installation and maintenance plans in Jaipur. Review child services and starting prices before booking.',
    primary:['geyser repair in Jaipur','geyser service Jaipur'],
    secondary:['water heater repair Jaipur','geyser technician Jaipur'],
    longTail:['book geyser repair near me Jaipur','geyser service at home Jaipur'],
  },
  'water-purifier':{
    title:'Water Purifier Repair & Service in Jaipur',
    metaDescription:'Book water purifier repair and service in Jaipur. Compare RO service, filter replacement and installation plans on Allvia.',
    h1:'Water Purifier Repair & Service in Jaipur',
    intro:'Compare RO and water purifier service, repair, filter and installation plans in Jaipur. See inclusions and starting prices before booking.',
    primary:['water purifier service in Jaipur','RO repair in Jaipur'],
    secondary:['water purifier repair Jaipur','RO service at home Jaipur'],
    longTail:['book RO service near me Jaipur','water purifier repair at home Jaipur'],
  },
  'kitchen-chimney':{
    title:'Kitchen Chimney Repair & Service in Jaipur',
    metaDescription:'Book kitchen chimney repair and service in Jaipur. Compare cleaning, repair and installation plans with clear starting prices on Allvia.',
    h1:'Kitchen Chimney Repair & Service in Jaipur',
    intro:'Compare kitchen chimney cleaning, repair and installation plans in Jaipur. Review plan inclusions, duration and starting prices before booking.',
    primary:['kitchen chimney service in Jaipur','chimney repair in Jaipur'],
    secondary:['chimney cleaning Jaipur','kitchen chimney technician Jaipur'],
    longTail:['book chimney repair near me Jaipur','kitchen chimney service at home Jaipur'],
  },
  'painting-waterproofing':{
    title:'Painting & Waterproofing Services in Jaipur',
    metaDescription:'Book painting and waterproofing services in Jaipur. Compare home-care plans, inclusions and starting prices before confirming with Allvia.',
    h1:'Painting & Waterproofing Services in Jaipur',
    intro:'Compare painting and waterproofing plans in Jaipur for walls, rooms and home maintenance. Review scope and starting prices before booking.',
    primary:['painting services in Jaipur','waterproofing services in Jaipur'],
    secondary:['home painting Jaipur','wall waterproofing Jaipur'],
    longTail:['book house painting near me Jaipur','waterproofing service at home Jaipur'],
  },
  'hire-driver':{
    title:'Hire a Driver in Jaipur | Hourly & Trip Booking',
    metaDescription:'Hire a driver in Jaipur for hourly, day or trip needs. Compare available driver plans, duration and starting prices on Allvia.',
    h1:'Hire a Driver in Jaipur',
    intro:'Compare hourly, day and trip driver plans in Jaipur. Review the available duration and starting price before sending your booking request.',
    primary:['hire a driver in Jaipur','driver hire Jaipur'],
    secondary:['professional driver on demand Jaipur','hourly driver Jaipur'],
    longTail:['book a driver near me Jaipur','driver for a day in Jaipur'],
  },
  'car-pooling':{
    title:'Car Pooling in Jaipur | Find a Ride',
    metaDescription:'Explore car-pooling options in Jaipur. Compare available ride plans and booking details before requesting a trip through Allvia.',
    h1:'Car Pooling in Jaipur',
    intro:'Explore car-pooling options in Jaipur with route and booking details shown before you send a request. Availability is confirmed for the selected location.',
    primary:['car pooling in Jaipur','carpool Jaipur'],
    secondary:['shared rides Jaipur','ride sharing Jaipur'],
    longTail:['find a car pool near me Jaipur','book a shared ride in Jaipur'],
  },
};

function serviceSeoCopy(service:ServiceCatalogItem,brand:string){
  const preset=serviceSeoPresets[service.id];
  if(preset)return {...preset,title:`${preset.title} | ${brand}`,keywords:{primary:preset.primary,secondary:preset.secondary,longTail:preset.longTail,intent:['commercial','transactional','local','near-me']}};
  const name=service.name;
  return {
    title:`${name} in Jaipur | ${brand}`,
    metaDescription:`Book ${name.toLowerCase()} in Jaipur. Compare active service plans, inclusions, durations and starting prices before confirmation.`,
    h1:`${name} in Jaipur`,
    intro:`Compare ${name.toLowerCase()} options in Jaipur, review active plan details and send a booking request after selecting your area.`,
    keywords:{primary:[`${name} in Jaipur`,`${name} Jaipur`],secondary:[`${name.toLowerCase()} service Jaipur`],longTail:[`${name.toLowerCase()} near me in Jaipur`,`book ${name.toLowerCase()} at home Jaipur`],intent:['commercial','transactional','local','near-me']},
  };
}

function defaultCategories(catalog:ServiceCatalogItem[]):SeoCategory[]{
  const categoryNames=[...new Set(catalog.map(item=>item.category))];
  return categoryNames.map(catalogCategory=>{
    const preset=categoryPresets.find(item=>item[1]===catalogCategory);
    const slug=preset?.[0]||slugify(catalogCategory);
    const name=preset?.[2]||catalogCategory;
    return {
      id:`category-${slug}`,
      name,
      slug,
      catalogCategory,
      title:`${name} in Jaipur | Allvia`,
      metaDescription:`Explore ${name.toLowerCase()} services in Jaipur. Compare available options, plans and transparent starting prices before you book.`,
      h1:`${name} in Jaipur`,
      intro:`Browse ${name.toLowerCase()} options available through Allvia. Select a service to compare its child services and plans.`,
      published:true,
      indexable:true,
      keywords:{primary:[`${name} in Jaipur`],secondary:[`${name} services Jaipur`,`professional ${name.toLowerCase()} Jaipur`],longTail:[`book ${name.toLowerCase()} at home Jaipur`,`best ${name.toLowerCase()} service near me`],intent:['commercial','transactional','near-me']},
    };
  });
}

function defaultCities():SeoCity[]{
  return [{
    id:'city-jaipur',countrySlug:'india',countryName:'India',stateSlug:'rajasthan',stateName:'Rajasthan',citySlug:'jaipur',cityName:'Jaipur',
    title:'At-home services in Jaipur | Allvia',
    metaDescription:'Find appliance repair, salon at home, cleaning, painting and driver services in Jaipur with clear plans and booking support.',
    h1:'At-home services in Jaipur',
    intro:'Explore home, beauty and everyday travel services for Jaipur. Choose a service, review its plan details and confirm your request with your name and phone number.',
    published:true,indexable:true,
  }];
}

function defaultLocalities():SeoLocality[]{
  return jaipurLocalitySeeds.map(([name,pincodes])=>{
    const slug=slugify(name);
    return {
      id:`locality-jaipur-${slug}`,
      citySlug:'jaipur',slug,name,
      title:`At-home services in ${name}, Jaipur | Allvia`,
      metaDescription:`Explore service options for ${name}, Jaipur. Availability is published only after local coverage is verified by the operations team.`,
      h1:`At-home services in ${name}, Jaipur`,
      intro:`This ${name} service-area page is ready for verified local coverage, service links and booking information.`,
      coverageStatus:'pending',published:false,indexable:false,nearbyLocalities:[],
      pincodes:[...pincodes],availableServiceIds:[],postalVerificationStatus:'unverified',postalSources:['User-provided Jaipur locality list'],verificationNote:'Area and PIN are candidate coverage data. Operations must verify postal mapping and service availability before publishing this locality.',
    };
  });
}

function serviceFaqs(service:ServiceCatalogItem):SeoFaq[]{
  const firstChild=service.subServices.find(sub=>sub.active)?.children.find(child=>child.active);
  const activePrices=service.subServices.flatMap(sub=>sub.children.flatMap(child=>child.plans.filter(plan=>plan.active).map(plan=>plan.price))).filter(price=>Number.isFinite(price));
  const startingPrice=activePrices.length?Math.min(...activePrices):undefined;
  return [
    {question:`What can I book under ${service.name}?`,answer:`${service.description} Choose a sub-service and child service to see the currently active plans and inclusions.`},
    {question:`How is the price for ${service.name} shown?`,answer:firstChild&&startingPrice!==undefined ? `Plans start from Rs ${startingPrice}. Parts or materials, if required, are quoted separately after inspection.` : 'Choose an active plan to see its current starting price before confirming your request.'},
    {question:`Is ${service.name} available in my area?`,answer:'Select your city and locality first. The operations team controls which localities are published, so unavailable or unverified areas are not presented as confirmed coverage.'},
  ];
}

function defaultServices(catalog:ServiceCatalogItem[]):SeoService[]{
  return catalog.map(service=>{
    const copy=serviceSeoCopy(service,defaultSeoConfig.brandName);
    return {
      id:`service-${service.id}`,
      serviceId:service.id,
      slug:service.id,
      title:copy.title,
      metaDescription:copy.metaDescription,
      h1:copy.h1,
      intro:copy.intro,
      published:service.active,
      indexable:service.active,
      faqs:serviceFaqs(service),
      keywords:copy.keywords,
    };
  });
}

function defaultServiceLocalities(catalog:ServiceCatalogItem[],cities:SeoCity[],localities:SeoLocality[],services:SeoService[],brand=defaultSeoConfig.brandName):SeoServiceLocality[]{
  const cityName=(citySlug:string)=>cities.find(city=>city.citySlug===citySlug)?.cityName||citySlug;
  return localities
    .filter(locality=>locality.coverageStatus==='verified'&&locality.published&&Array.isArray(locality.availableServiceIds)&&locality.availableServiceIds.length>0)
    .flatMap(locality=>locality.availableServiceIds.flatMap(serviceId=>{
      const service=services.find(item=>item.serviceId===serviceId&&item.published);
      const catalogService=catalog.find(item=>item.id===serviceId&&item.active);
      if(!service||!catalogService)return [];
      const city=cityName(locality.citySlug);
      const id=`service-locality-${locality.citySlug}-${locality.slug}-${service.serviceId}`;
      return [{
        id,citySlug:locality.citySlug,localitySlug:locality.slug,serviceId:service.serviceId,serviceSlug:service.slug,
        title:`${catalogService.name} in ${locality.name}, ${city} | ${brand}`,
        metaDescription:`Book ${catalogService.name.toLowerCase()} in ${locality.name}, ${city}. Compare verified service options, active plans and starting prices before you request a visit.`,
        h1:`${catalogService.name} in ${locality.name}, ${city}`,
        intro:`Compare ${catalogService.name.toLowerCase()} plans available for verified coverage in ${locality.name}. Review child services, inclusions and starting prices before booking.`,
        published:service.published&&locality.published,
        indexable:service.indexable&&locality.indexable,
        faqs:serviceFaqs(catalogService),keywords:{primary:[`${catalogService.name} in ${locality.name}`,`${catalogService.name} in ${city}`],secondary:[`${catalogService.name.toLowerCase()} ${locality.name}`,`book ${catalogService.name.toLowerCase()} ${locality.name}`],longTail:[`${catalogService.name.toLowerCase()} near me in ${locality.name}`,`verified ${catalogService.name.toLowerCase()} service ${locality.name}`],intent:['commercial','transactional','local']},
      }];
    }));
}

function mergeRows<T extends {id:string}>(defaults:T[],stored:T[]|undefined){
  const storedMap=new Map((stored||[]).map(row=>[row.id,row]));
  const merged=defaults.map(row=>({...row,...(storedMap.get(row.id)||{})}));
  const known=new Set(defaults.map(row=>row.id));
  return [...merged,...(stored||[]).filter(row=>!known.has(row.id))];
}

function normalizeBrandText(value:unknown):unknown{
  if(typeof value==='string')return value.replaceAll('My App','Allvia').replaceAll('MY APP','ALLVIA');
  if(Array.isArray(value))return value.map(normalizeBrandText);
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,normalizeBrandText(item)]));
  return value;
}

function mergeStore(stored:Partial<SeoStore>|undefined,catalog:ServiceCatalogItem[]):SeoStore{
  const normalized=normalizeBrandText(stored) as Partial<SeoStore>|undefined;
  const config={...defaultSeoConfig,...(normalized?.config||{})};
  const services=defaultServices(catalog);
  const storedServices=(normalized?.services||[]).map(row=>{
    const current=services.find(item=>item.id===row.id||item.serviceId===row.serviceId);
    if(!current)return row;
    const catalogService=catalog.find(item=>item.id===current.serviceId);
    const legacyTitle=catalogService?`${catalogService.name} in Jaipur | Allvia`:'';
    const legacyMeta=catalogService?`Book ${catalogService.name.toLowerCase()} in Jaipur with clear service options, child services and plans shown before confirmation.`:'';
    const legacyH1=catalogService?`${catalogService.name} in Jaipur`:'';
    const legacyIntro=catalogService?`Compare ${catalogService.name.toLowerCase()} options, review plan inclusions and send a booking request after selecting your area.`:'';
    return {
      ...current,
      ...row,
      title:!row.title||row.title===legacyTitle?current.title:row.title,
      metaDescription:!row.metaDescription||row.metaDescription===legacyMeta?current.metaDescription:row.metaDescription,
      h1:!row.h1||row.h1===legacyH1?current.h1:row.h1,
      intro:!row.intro||row.intro===legacyIntro?current.intro:row.intro,
      published:current.published&&row.published,
      indexable:current.published&&row.indexable,
      faqs:Array.isArray(row.faqs)&&row.faqs.length?row.faqs:current.faqs,
    };
  });
  const categories=mergeRows(defaultCategories(catalog),normalized?.categories);
  const cities=mergeRows(defaultCities(),normalized?.cities);
  const defaultLocalityRows=defaultLocalities();
  const localities:SeoLocality[]=mergeRows(defaultLocalityRows,normalized?.localities).map(locality=>{
    const fallback=defaultLocalityRows.find(row=>row.id===locality.id);
    const postalVerificationStatus:SeoLocality['postalVerificationStatus']=locality.postalVerificationStatus==='verified'||locality.postalVerificationStatus==='conflicting'?locality.postalVerificationStatus:'unverified';
    const pincodes=Array.isArray(locality.pincodes)&&locality.pincodes.length?locality.pincodes:(fallback?.pincodes||[]);
    return {...locality,pincodes,availableServiceIds:Array.isArray(locality.availableServiceIds)?locality.availableServiceIds:[],postalVerificationStatus,postalSources:Array.isArray(locality.postalSources)&&locality.postalSources.length?locality.postalSources:(fallback?.postalSources||[]),verificationNote:typeof locality.verificationNote==='string'&&locality.verificationNote.trim()?locality.verificationNote:(fallback?.verificationNote||'Postal mapping and operational coverage must be verified before publishing this locality.')};
  });
  const serviceLocalities=mergeRows(defaultServiceLocalities(catalog,cities,localities,services,config.brandName),normalized?.serviceLocalities);
  return {
    config,
    categories,
    cities,
    localities,
    services:mergeRows(services,storedServices),
    serviceLocalities,
  };
}

async function seoCollection(){
  const mongoUri=process.env.MONGODB_URI;
  if(!mongoUri||Date.now()<mongoUnavailableUntil)return undefined;
  if(!seoClient)seoClient=new MongoClient(mongoUri,{serverSelectionTimeoutMS:3000,connectTimeoutMS:3000});
  try{await seoClient.connect();return seoClient.db().collection<SeoStore & {_id:string}>('seo_config')}catch{mongoUnavailableUntil=Date.now()+60000;return undefined}
}

export async function readSeoStore():Promise<SeoStore>{
  const catalog=await readServiceCatalog();
  try{
    const collection=await seoCollection();
    const stored=collection?await collection.findOne({_id:'global'}):null;
    if(stored){const {_id,...store}=stored;return mergeStore(store,catalog)}
  }catch(error){logServerError('Mongo SEO read fallback',error)}
  try{return mergeStore(JSON.parse(await readFile(seoFile,'utf8')),catalog)}catch{return mergeStore(undefined,catalog)}
}

export async function saveSeoStore(value:Partial<SeoStore>):Promise<SeoStore>{
  const current=await readSeoStore();
  const next:SeoStore={
    config:{...current.config,...(value.config||{})},
    categories:Array.isArray(value.categories)?value.categories:current.categories,
    cities:Array.isArray(value.cities)?value.cities:current.cities,
    localities:Array.isArray(value.localities)?value.localities:current.localities,
    services:Array.isArray(value.services)?value.services:current.services,
    serviceLocalities:Array.isArray(value.serviceLocalities)?value.serviceLocalities:current.serviceLocalities,
  };
  try{
    const collection=await seoCollection();
    if(collection){await collection.updateOne({_id:'global'},{$set:next},{upsert:true});return next}
  }catch(error){logServerError('Mongo SEO write fallback',error)}
  await mkdir(path.dirname(seoFile),{recursive:true});
  await writeFile(seoFile,JSON.stringify(next,null,2),'utf8');
  return next;
}

export function publicSeoStore(store:SeoStore):SeoStore{
  const activeIds=new Set(store.services.filter(service=>service.published).map(service=>service.serviceId));
  const localities=store.localities.filter(locality=>locality.coverageStatus==='pending'||(locality.published&&locality.indexable&&locality.coverageStatus==='verified'));
  const localityKeys=new Set(localities.filter(locality=>locality.published&&locality.indexable&&locality.coverageStatus==='verified').map(locality=>`${locality.citySlug}:${locality.slug}`));
  return {
    ...store,
    categories:store.categories.filter(category=>category.published),
    cities:store.cities.filter(city=>city.published),
    localities,
    services:store.services.filter(service=>service.published&&activeIds.has(service.serviceId)),
    serviceLocalities:store.serviceLocalities.filter(item=>item.published&&item.indexable&&activeIds.has(item.serviceId)&&localityKeys.has(`${item.citySlug}:${item.localitySlug}`)&&localities.some(locality=>locality.citySlug===item.citySlug&&locality.slug===item.localitySlug&&locality.availableServiceIds.includes(item.serviceId))),
  };
}
