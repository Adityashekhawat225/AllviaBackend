import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {logServerError} from './server-log';

export type ServicePlan={id:string;name:string;price:number;oldPrice?:number;duration:string;description:string;includes:string[];active:boolean};
export type ChildService={id:string;name:string;description:string;plans:ServicePlan[];active:boolean};
export type SubService={id:string;name:string;description:string;children:ChildService[];active:boolean};
export type ServiceCatalogItem={id:string;name:string;category:string;description:string;image:string;active:boolean;subServices:SubService[]};

const catalogFile=path.resolve(process.cwd(),'data/service-catalog.json');
let catalogClient:MongoClient|undefined;
let mongoUnavailableUntil=0;

const plan=(id:string,name:string,price:number,duration:string,description:string,includes:string[],oldPrice?:number):ServicePlan=>({id,name,price,oldPrice,duration,description,includes,active:true});
const child=(id:string,name:string,description:string,plans:ServicePlan[]):ChildService=>({id,name,description,plans,active:true});
const sub=(id:string,name:string,description:string,children:ChildService[]):SubService=>({id,name,description,children,active:true});

export const defaultServiceCatalog:ServiceCatalogItem[]=[
  {id:'womens-salon',name:"Women's salon",category:'Beauty & salon',description:'Salon-quality beauty and grooming at your doorstep.',image:'/services/optimized/womens-salon-premium.png',active:true,subServices:[
    sub('women-hair','Hair & styling','Expert hair care for a polished everyday look.',[
      child('women-haircut','Haircut & styling','Consultation, haircut and finishing style.',[plan('women-haircut-basic','Cut & style',649,'60 mins','A clean cut with a professional finish.',['Hair consultation','Cut and style'],948),plan('women-haircut-premium','Cut, wash & style',949,'90 mins','Complete wash, cut and premium finish.',['Hair wash','Cut and style','Blow-dry'],1199)]),
      child('women-hairspa','Hair spa','Nourishing care for dry and stressed hair.',[plan('women-spa-essential','Essential hair spa',899,'75 mins','Deep conditioning for soft, healthy-looking hair.',['Hair spa','Head massage'],1099),plan('women-spa-luxe','Luxe hair spa',1299,'105 mins','Premium repair ritual with extended massage.',['Premium hair spa','Steam treatment','Head massage'],1599)])
    ]),
    sub('women-skin','Skin & glow','At-home skin care with hygienic, trained professionals.',[
      child('women-facial','Facial & cleanup','Fresh glow with a skin-friendly routine.',[plan('women-cleanup','Signature cleanup',699,'60 mins','Cleansing, exfoliation and hydration.',['Cleanse','Exfoliation','Face massage'],849),plan('women-facial-glow','Glow facial',1099,'80 mins','A complete facial ritual for a refreshed glow.',['Cleanse','Facial massage','Mask','Moisturise'],1399)]),
      child('women-waxing','Threading & waxing','Smooth, neat grooming for your chosen areas.',[plan('women-waxing-basic','Arms & underarms waxing',389,'45 mins','Comfortable waxing for everyday grooming.',['Full arms','Underarms'],499),plan('women-waxing-full','Full body waxing',1519,'120 mins','A complete waxing service at home.',['Full arms','Full legs','Underarms','Stomach'],1799)])
    ]),
    sub('women-spa-nails','Spa & nails','Relaxing self-care sessions at home.',[
      child('women-mani-pedi','Manicure & pedicure','Clean, shape and pamper hands and feet.',[plan('women-mani-pedi-basic','Essential mani-pedi',699,'80 mins','Neat nail care with a relaxing finish.',['Manicure','Pedicure'],849),plan('women-mani-pedi-premium','Candle spa mani-pedi',1059,'100 mins','A premium soak and massage ritual.',['Candle soak','Manicure','Pedicure','Foot massage'],1299)]),
      child('women-head-massage','Head & shoulder massage','Pressure-point focused relaxation.',[plan('women-head-massage-20','Head massage',249,'20 mins','Quick relaxation for a busy day.',['Head massage'],299),plan('women-head-massage-40','Head & shoulder ritual',449,'40 mins','Extended head and shoulder massage.',['Head massage','Shoulder massage'],549)])
    ])
  ]},
  {id:'mens-salon',name:"Men's salon",category:'Beauty & salon',description:'Sharp grooming and relaxing care at home.',image:'/services/optimized/mens-salon-premium.png',active:true,subServices:[
    sub('men-hair-beard','Hair & beard','Everyday cuts, styling and beard grooming.',[
      child('men-cut-beard','Haircut & beard styling','A complete haircut and beard finish.',[plan('men-grooming-essential','Grooming essentials',532,'65 mins','A polished haircut and beard routine.',['Haircut','Beard trim','Head massage'],587),plan('men-grooming-premium','Premium hair & beard',799,'85 mins','Extended grooming with a premium finish.',['Haircut','Beard styling','Face cleanse','Head massage'],999)]),
      child('men-hair-colour','Hair colour','Professional application with an even finish.',[plan('men-colour-basic','Hair colour application',499,'60 mins','Application service; keep your preferred product ready.',['Colour application'],558),plan('men-colour-premium','Colour & care',799,'90 mins','Colour application with a conditioning finish.',['Colour application','Conditioning','Head massage'],949)])
    ]),
    sub('men-face-care','Face care','Clean, refreshed skin without leaving home.',[
      child('men-cleanup','Facial & cleanup','A fresh, hygienic face-care routine.',[plan('men-cleanup-basic','Charcoal cleanup',449,'45 mins','Deep cleanse and hydration.',['Cleanse','Scrub','Mask'],549),plan('men-cleanup-premium','Premium facial',699,'65 mins','A full facial ritual with massage.',['Cleanse','Facial massage','Mask','Moisturise'],849)]),
      child('men-detan','Detan','Targeted care for dull-looking skin.',[plan('men-detan-basic','Face detan',349,'35 mins','Quick detan care for the face.',['Cleanse','Detan'],449),plan('men-detan-full','Face & neck detan',549,'50 mins','Extended detan care for face and neck.',['Cleanse','Face detan','Neck detan'],699)])
    ]),
    sub('men-massage-nails','Massage & nails','Simple relaxation and foot care.',[
      child('men-massage','Head & shoulder massage','Relaxation focused on head, neck and shoulders.',[plan('men-massage-20','Quick comfort massage',349,'20 mins','A short pressure-point session.',['Head massage','Shoulder massage'],449),plan('men-massage-40','Deep comfort massage',549,'40 mins','Extended care for tired shoulders.',['Head massage','Neck massage','Shoulder massage'],699)]),
      child('men-pedicure','Manicure & pedicure','Clean and refresh hands or feet.',[plan('men-pedicure-basic','Essential pedicure',499,'50 mins','Neat, hygienic foot care.',['Soak','Nail care','Foot massage'],599),plan('men-pedicure-premium','Spa pedicure',799,'75 mins','Premium soak, scrub and massage.',['Spa soak','Scrub','Nail care','Foot massage'],949)])
    ])
  ]},
  {id:'home-cleaning',name:'Home cleaning',category:'Home services',description:'A cleaner, lighter home with trained professionals.',image:'/services/optimized/home-cleaning.jpg',active:true,subServices:[
    sub('clean-full-home','Full home cleaning','Deep cleaning by room and home size.',[
      child('clean-1bhk','1 BHK cleaning','Detailed cleaning for a compact home.',[plan('clean-1bhk-basic','Essential 1 BHK',999,'3 hrs','Everyday deep clean for a 1 BHK home.',['Dusting','Floor cleaning','Kitchen surface clean','Bathroom clean'],1199),plan('clean-1bhk-premium','Premium 1 BHK',1499,'4 hrs','More detailed cleaning with appliance exteriors.',['Essential clean','Window dusting','Appliance exterior clean'],1799)]),
      child('clean-2bhk','2 BHK cleaning','Detailed cleaning for a family home.',[plan('clean-2bhk-basic','Essential 2 BHK',1299,'4 hrs','Complete cleaning for a 2 BHK home.',['Dusting','Floor cleaning','Kitchen surface clean','Bathroom clean'],1499),plan('clean-2bhk-premium','Premium 2 BHK',1799,'5 hrs','Extended deep clean with extra detailing.',['Essential clean','Window dusting','Appliance exterior clean'],2199)])
    ]),
    sub('clean-kitchen-bath','Kitchen & bathroom','High-touch areas cleaned with care.',[
      child('clean-kitchen','Kitchen cleaning','Degreasing and surface cleaning for your kitchen.',[plan('clean-kitchen-basic','Kitchen refresh',599,'90 mins','Surface and cabinet-front cleaning.',['Chimney exterior','Countertop','Cabinet fronts'],749),plan('clean-kitchen-deep','Kitchen deep clean',899,'2 hrs 30 mins','Detailed degreasing for a fresher kitchen.',['Degreasing','Tiles','Cabinets','Chimney exterior'],1099)]),
      child('clean-bathroom','Bathroom cleaning','Hygienic deep cleaning for bathrooms.',[plan('clean-bathroom-basic','Bathroom clean',499,'60 mins','Professional clean for one bathroom.',['Fixtures','Tiles','Floor'],599),plan('clean-bathroom-deep','Bathroom deep clean',799,'90 mins','Detailed descaling and stain treatment.',['Descaling','Tiles','Fixtures','Floor'],949)])
    ]),
    sub('clean-sofa-carpet','Sofa & carpet','Freshen soft surfaces at home.',[
      child('clean-sofa','Sofa cleaning','Fabric-safe cleaning for sofas.',[plan('clean-sofa-3','3-seater sofa',399,'60 mins','Professional sofa surface cleaning.',['Vacuum','Shampoo clean'],499),plan('clean-sofa-5','5-seater sofa',699,'90 mins','Deep cleaning for a larger sofa.',['Vacuum','Shampoo clean','Spot treatment'],849)]),
      child('clean-carpet','Carpet cleaning','Clean and refresh your carpet.',[plan('clean-carpet-small','Small carpet clean',499,'60 mins','Clean one small carpet at home.',['Vacuum','Shampoo clean'],599),plan('clean-carpet-large','Large carpet clean',899,'100 mins','Deep clean for a larger carpet.',['Vacuum','Shampoo clean','Spot treatment'],1099)])
    ])
  ]},
  {id:'ac-repair',name:'AC repair',category:'Appliances',description:'Service, repair and installation for split and window ACs.',image:'/services/optimized/appliance-care.jpg',active:true,subServices:[
    sub('ac-service','AC service','Preventive cleaning for better cooling.',[
      child('ac-foam-jet','Foam & jet service','Indoor-unit cleaning with foam and jet spray.',[plan('ac-foam-jet','Foam-jet AC service',625,'90 mins','Applicable for split and window ACs.',['Indoor unit clean','Foam wash','Jet spray','Free gas check'],799),plan('ac-power-jet','Power-jet AC service',799,'120 mins','A deeper service for heavy dust and low airflow.',['Foam-jet service','Outdoor unit clean','Free gas check'],999)])
    ]),
    sub('ac-repair-gas','Repair & gas refill','Inspection first, clear quote before repair.',[
      child('ac-checkup','AC check-up','Complete check-up to identify the issue.',[plan('ac-checkup','AC check-up',315,'45 mins','Technician diagnosis before any repair.',['Issue diagnosis','Basic safety check'],399)]),
      child('ac-gas','Gas refill & leak check','Cooling issue inspection and gas work.',[plan('ac-gas-check','Gas refill & check-up',2499,'150 mins','Gas refill after leak and pressure checks.',['Leak check','Gas refill','Cooling test'],3000)])
    ]),
    sub('ac-installation','Installation & uninstallation','Careful setup or removal.',[
      child('ac-install','AC installation','Indoor and outdoor unit installation.',[plan('ac-install','AC installation',835,'150 mins','Installation with free gas check.',['Indoor unit fitting','Outdoor unit fitting','Free gas check'],999)]),
      child('ac-uninstall','AC uninstallation','Safe removal of split or window AC.',[plan('ac-uninstall','AC uninstallation',680,'90 mins','Careful removal for shifting or replacement.',['Safe gas recovery','Indoor removal','Outdoor removal'],799)])
    ])
  ]},
  {id:'refrigerator',name:'Refrigerator',category:'Appliances',description:'Cooling, repair and installation support.',image:'/services/optimized/appliance-care.jpg',active:true,subServices:[
    sub('fridge-repair','Repair & diagnosis','Get the fault identified before work begins.',[
      child('fridge-checkup','Refrigerator check-up','Complete inspection for cooling and electrical issues.',[plan('fridge-checkup','Check-up visit',199,'45 mins','Diagnosis and repair estimate.',['Cooling check','Electrical check','Written estimate'],299)]),
      child('fridge-no-cooling','No cooling repair','Troubleshoot common cooling complaints.',[plan('fridge-no-cooling','Cooling issue visit',399,'60 mins','Inspection for no-cooling and weak-cooling issues.',['Diagnosis','Thermostat check','Repair estimate'],599)])
    ]),
    sub('fridge-service','Service & gas','Keep the appliance running efficiently.',[
      child('fridge-deep-clean','Deep clean service','Hygienic cleaning for the appliance.',[plan('fridge-deep-clean','Refrigerator service',499,'75 mins','Interior and exterior service clean.',['Coil dusting','Interior clean','Drain check'],699)]),
      child('fridge-gas','Gas charging','Cooling gas check and charging.',[plan('fridge-gas','Gas charging & test',999,'120 mins','Gas work after leak and pressure checks.',['Leak check','Gas charging','Cooling test'],1299)])
    ]),
    sub('fridge-install','Move & install','Help with setup and shifting.',[
      child('fridge-installation','Installation','Level and place the refrigerator safely.',[plan('fridge-installation','Refrigerator installation',399,'45 mins','Safe setup and basic checks.',['Positioning','Leveling','Power check'],499)]),
      child('fridge-uninstall','Uninstallation','Prepare the appliance for shifting.',[plan('fridge-uninstall','Refrigerator uninstallation',249,'30 mins','Safe disconnection before shifting.',['Power disconnection','Safe removal'],349)])
    ])
  ]},
  {id:'microwave',name:'Microwave',category:'Appliances',description:'Microwave check-up, service and repair.',image:'/services/optimized/appliance-care.jpg',active:true,subServices:[
    sub('microwave-repair','Repair & diagnosis','Find the issue before parts are replaced.',[
      child('microwave-checkup','Microwave check-up','Diagnosis for heating, power and display issues.',[plan('microwave-checkup','Check-up visit',199,'45 mins','Complete issue diagnosis.',['Heating check','Power check','Repair estimate'],299)]),
      child('microwave-repair','Microwave repair','Repair support for common appliance faults.',[plan('microwave-repair','Repair visit',399,'60 mins','Inspection and minor repair labour.',['Diagnosis','Minor adjustment','Repair estimate'],599)])
    ]),
    sub('microwave-service','Care & installation','Keep your kitchen appliance clean and ready.',[
      child('microwave-clean','Microwave service','Deep clean and operating check.',[plan('microwave-clean','Microwave service',399,'60 mins','Hygienic service for regular use.',['Interior clean','Exterior clean','Safety check'],499)]),
      child('microwave-install','Microwave installation','Countertop or bracket setup support.',[plan('microwave-install','Installation visit',299,'45 mins','Safe placement and operating check.',['Positioning','Power check','Demo'],399)])
    ])
  ]},
  {id:'washing-machine',name:'Washing machine',category:'Appliances',description:'Repair, check-up, service and installation for top-load and front-load machines.',image:'/services/optimized/appliance-care.jpg',active:true,subServices:[
    sub('washer-service','Service & cleaning','Improve wash quality and machine performance.',[
      child('washer-jet','Washing machine jet service','Deep cleaning for top-load and front-load machines.',[plan('washer-jet','Washing machine jet service',1149,'90 mins','Improves wash quality and machine performance.',['Tub clean','Jet wash','Basic safety check'],1349)]),
      child('washer-checkup','Washing machine check-up','Diagnosis before repair or parts work.',[plan('washer-checkup','Check-up visit',199,'60 mins','Complete check-up and quote before repair.',['Fault diagnosis','Performance test','Repair estimate'],299)])
    ]),
    sub('washer-repair','Repair & parts','Resolve common washing machine faults.',[
      child('washer-repair','Washing machine repair','Repair support after professional diagnosis.',[plan('washer-repair','Repair visit',349,'60 mins','Labour visit with clear estimate.',['Diagnosis','Minor adjustment','Repair estimate'],499)]),
      child('washer-drain','Drain or spin issue','Troubleshoot drain, spin and vibration problems.',[plan('washer-drain','Drain & spin check',399,'75 mins','Diagnosis for drain and spin complaints.',['Drain check','Spin test','Repair estimate'],599)])
    ]),
    sub('washer-installation','Installation & uninstallation','Set up the appliance safely.',[
      child('washer-install','Washing machine installation','Professional setup and testing.',[plan('washer-install','Installation visit',399,'60 mins','Installation with cleanup after work.',['Inlet setup','Drain setup','Test cycle'],499)]),
      child('washer-uninstall','Washing machine uninstallation','Safe removal before shifting.',[plan('washer-uninstall','Uninstallation visit',299,'45 mins','Disconnect and prepare the machine for moving.',['Water disconnection','Power disconnection','Safe removal'],399)])
    ])
  ]},
  {id:'geyser',name:'Geyser',category:'Appliances',description:'Geyser servicing, repair and installation.',image:'/services/optimized/appliance-care.jpg',active:true,subServices:[
    sub('geyser-service','Service & cleaning','Keep heating performance reliable.',[
      child('geyser-service','Geyser service','General service for regular maintenance.',[plan('geyser-service','Geyser service',299,'60 mins','Basic service and safety check.',['Tank check','Heating check','Safety check'],399)]),
      child('geyser-descaling','Descaling service','Remove scale buildup from the heater.',[plan('geyser-descaling','Descaling service',599,'90 mins','Deep descaling for better heating.',['Descaling','Heating test','Leak check'],749)])
    ]),
    sub('geyser-repair','Repair & diagnosis','Identify heating or leakage issues.',[
      child('geyser-checkup','Geyser check-up','Inspection for no heat, noise or leakage.',[plan('geyser-checkup','Check-up visit',199,'45 mins','Diagnosis and quote before repair.',['Heating test','Leak check','Repair estimate'],299)]),
      child('geyser-repair','Geyser repair','Repair support after diagnosis.',[plan('geyser-repair','Repair visit',349,'60 mins','Labour visit for common faults.',['Diagnosis','Minor repair','Repair estimate'],499)])
    ]),
    sub('geyser-installation','Installation & removal','Safe fitting and removal.',[
      child('geyser-install','Geyser installation','Install a wall-mounted geyser safely.',[plan('geyser-install','Installation visit',699,'90 mins','Mounting and safety test.',['Mounting','Pipe connection','Safety test'],899)]),
      child('geyser-uninstall','Geyser uninstallation','Remove the existing geyser safely.',[plan('geyser-uninstall','Uninstallation visit',399,'60 mins','Safe disconnection and removal.',['Water isolation','Power isolation','Safe removal'],499)])
    ])
  ]},
  {id:'water-purifier',name:'Water purifier',category:'Appliances',description:'RO service, filter replacement and installation.',image:'/services/optimized/appliance-care.jpg',active:true,subServices:[
    sub('purifier-service','Service & maintenance','Keep your drinking water system working well.',[
      child('purifier-ro-service','RO service','Regular servicing and performance check.',[plan('purifier-ro-service','RO service',399,'60 mins','Service for common RO and UV purifiers.',['Membrane check','Filter check','Leak check'],499)]),
      child('purifier-filter','Filter replacement','Replace filters after inspection.',[plan('purifier-filter','Filter replacement visit',799,'75 mins','Filter replacement labour; parts quoted before work.',['Filter check','Replacement fitting','Water test'],999)])
    ]),
    sub('purifier-repair','Repair & diagnosis','Find leakage, taste and flow issues.',[
      child('purifier-checkup','Purifier check-up','Complete check-up before repair.',[plan('purifier-checkup','Check-up visit',199,'45 mins','Diagnosis and clear repair estimate.',['Flow check','Leak check','Water test'],299)]),
      child('purifier-repair','Purifier repair','Repair support after diagnosis.',[plan('purifier-repair','Repair visit',349,'60 mins','Labour visit for common faults.',['Diagnosis','Minor adjustment','Repair estimate'],499)])
    ]),
    sub('purifier-installation','Installation & shifting','Set up or move your purifier.',[
      child('purifier-install','Purifier installation','Install an RO or UV purifier.',[plan('purifier-install','Installation visit',499,'60 mins','Safe fitting and water-flow test.',['Wall fitting','Pipe connection','Water test'],649)]),
      child('purifier-uninstall','Purifier uninstallation','Remove the purifier before shifting.',[plan('purifier-uninstall','Uninstallation visit',299,'45 mins','Safe disconnection and removal.',['Water isolation','Pipe removal','Safe packing'],399)])
    ])
  ]},
  {id:'kitchen-chimney',name:'Kitchen chimney',category:'Appliances',description:'Deep cleaning, repair and installation for kitchen chimneys.',image:'/services/optimized/appliance-care.jpg',active:true,subServices:[
    sub('chimney-service','Cleaning & maintenance','Cut through grease and keep airflow clear.',[
      child('chimney-deep-clean','Deep chimney clean','Detailed grease and filter cleaning.',[plan('chimney-deep-clean','Deep chimney cleaning',599,'90 mins','Professional cleaning for the chimney and filters.',['Grease clean','Filter clean','Motor check'],799)]),
      child('chimney-filter','Filter service','Focus on filters and airflow.',[plan('chimney-filter','Filter maintenance',399,'60 mins','Filter cleaning and airflow test.',['Filter clean','Airflow test','Safety check'],499)])
    ]),
    sub('chimney-repair','Repair & diagnosis','Resolve noise, suction and motor issues.',[
      child('chimney-checkup','Chimney check-up','Diagnosis for suction and noise issues.',[plan('chimney-checkup','Check-up visit',249,'45 mins','Inspection and quote before repair.',['Suction test','Noise check','Repair estimate'],349)]),
      child('chimney-repair','Chimney repair','Repair labour after diagnosis.',[plan('chimney-repair','Repair visit',399,'60 mins','Labour support for common faults.',['Diagnosis','Minor adjustment','Repair estimate'],599)])
    ]),
    sub('chimney-installation','Installation & removal','Fit a chimney with safe alignment.',[
      child('chimney-install','Chimney installation','Mount and connect the chimney.',[plan('chimney-install','Installation visit',999,'120 mins','Safe mounting and airflow test.',['Mounting','Duct connection','Airflow test'],1199)]),
      child('chimney-uninstall','Chimney uninstallation','Remove the chimney for replacement.',[plan('chimney-uninstall','Uninstallation visit',599,'75 mins','Safe disconnection and removal.',['Power isolation','Duct removal','Safe removal'],749)])
    ])
  ]},
  {id:'painting-waterproofing',name:'Painting & waterproofing',category:'Home services',description:'Fresh walls and reliable waterproofing by trained professionals.',image:'/services/optimized/painting.jpg',active:true,subServices:[
    sub('painting-interior','Interior painting','Refresh rooms and homes with a neat finish.',[
      child('painting-room','Room painting','A single-room refresh with basic prep.',[plan('painting-room','One room painting',699,'1 day','Includes basic prep and two coats.',['Surface prep','Primer touch-up','Two coats'],999)]),
      child('painting-1bhk','1 BHK painting','A complete compact-home painting plan.',[plan('painting-1bhk','1 BHK refresh',4999,'2–3 days','Complete interior refresh for a 1 BHK home.',['Surface prep','Primer','Two coats','Cleanup'],5999)])
    ]),
    sub('waterproofing','Waterproofing','Protect wet areas and exposed surfaces.',[
      child('waterproof-bathroom','Bathroom waterproofing','Targeted waterproofing for bathroom dampness.',[plan('waterproof-bathroom','Bathroom waterproofing',999,'1 day','Inspection and targeted waterproofing work.',['Moisture check','Surface prep','Waterproof coat'],1499)]),
      child('waterproof-terrace','Terrace waterproofing','Help protect an exposed terrace.',[plan('waterproof-terrace','Terrace waterproofing',2499,'2 days','A practical waterproofing treatment for small terraces.',['Surface prep','Crack treatment','Waterproof coat'],3499)])
    ])
  ]},
  {id:'hire-driver',name:'Hire a driver',category:'Driver services',description:'Verified professional drivers for your own car, cab or daily routine.',image:'/services/optimized/driver-hire-rajasthani.jpg',active:true,subServices:[
    sub('driver-only','Your car, our driver','A verified chauffeur for your own car.',[
      child('driver-local','Local driver on demand','Short city trips and daily travel.',[plan('driver-4h','First 4 hours',499,'4 hrs','Short local trips and city errands.',['Verified driver','Own-car driving','Basic support'],599),plan('driver-8h','Full day driver',899,'8 hrs','Office commutes and family travel.',['Verified driver','Own-car driving','Basic support'],999),plan('driver-10h','Extended day',1099,'10 hrs','Extended daily travel across Jaipur.',['Verified driver','Own-car driving','Basic support'],1299),plan('driver-12h','Long duty',1299,'12 hrs','Long journeys and full-day events.',['Verified driver','Own-car driving','Basic support'],1499)]),
      child('driver-outstation','Outstation / multi-day','Driver for longer journeys; food and stay extra.',[plan('driver-outstation','Outstation driver',1200,'Per day','Professional driver for outstation or multi-day travel.',['Verified driver','Own-car driving','Trip support'],1400)])
    ]),
    sub('cab-driver','Cab + driver','A car and professional driver for the trip.',[
      child('driver-hatchback','Hatchback cab','Comfortable 5-seater city/outstation cab.',[plan('cab-hatchback','Hatchback package',3000,'Up to 250 km','Flat fare; extra distance billed separately.',['Car + driver','Up to 250 km','Trip support'],3500)]),
      child('driver-suv','SUV cab','A roomier 5/7-seater for groups and luggage.',[plan('cab-suv','SUV package',3500,'Up to 250 km','Flat fare; extra distance billed separately.',['SUV + driver','Up to 250 km','Trip support'],4000)])
    ]),
    sub('permanent-driver','Permanent driver','A dedicated driver for your daily routine.',[
      child('driver-monthly','Monthly plans','Dedicated professional for regular travel.',[plan('driver-monthly-6','6–8 hours / day',15000,'Per month','Dedicated driver for a consistent daily routine.',['Verified driver','Monthly assignment','Daily commute support'],17000),plan('driver-monthly-8','8–10 hours / day',18000,'Per month','Extended monthly driver plan.',['Verified driver','Monthly assignment','Daily commute support'],20000),plan('driver-monthly-10','10–12 hours / day',22000,'Per month','Long-duty monthly driver plan.',['Verified driver','Monthly assignment','Daily commute support'],24000)])
    ])
  ]},
  {id:'car-pooling',name:'Car pooling',category:'Driver services',description:'Verified shared rides for city commutes and intercity journeys across Jaipur.',image:'/services/optimized/car-pooling-jaipur.png',active:true,subServices:[
    sub('pool-city','City rides','Share a verified ride for everyday travel around Jaipur.',[
      child('pool-city-seat','Book a city seat','Reserve a seat on a matched city route.',[
        plan('pool-city-seat','City shared ride',149,'Up to 60 mins','A comfortable shared ride for a short city journey.',['Verified driver','Seat reservation','Trip support'],199),
        plan('pool-city-return','City return ride',249,'Up to 120 mins','A shared ride for a same-day return commute.',['Verified driver','Seat reservation','Return trip support'],299)
      ]),
      child('pool-daily-commute','Daily commute pool','A practical option for regular home-to-work travel.',[
        plan('pool-daily-commute','Daily commute seat',99,'Per ride','Match with a verified route for your recurring commute.',['Route matching','Verified driver','Seat reservation'],149)
      ])
    ]),
    sub('pool-intercity','Intercity rides','Share longer routes with verified riders and drivers.',[
      child('pool-intercity-seat','Book an intercity seat','Reserve a seat for a Jaipur-to-nearby-city journey.',[
        plan('pool-intercity-seat','Intercity shared ride',399,'Per seat','A verified shared ride for an intercity route.',['Route matching','Verified driver','Live trip support'],499),
        plan('pool-intercity-comfort','Comfort intercity ride',599,'Per seat','More flexible pickup timing and a comfortable shared journey.',['Priority matching','Verified driver','Trip support'],749)
      ])
    ]),
    sub('pool-recurring','Recurring routes','Set up dependable shared travel for your regular route.',[
      child('pool-weekly-route','Weekly route pass','A planned shared route for repeated journeys.',[
        plan('pool-weekly-route','Weekly commute pass',699,'7 days','Seven days of route-based shared commute support.',['Route matching','Priority seat access','Trip support'],899)
      ])
    ])
  ]}
];

function addMissingBuiltInServices(rows:ServiceCatalogItem[]):ServiceCatalogItem[]{
  const existingIds=new Set(rows.map(row=>row.id));
  return [...rows,...defaultServiceCatalog.filter(service=>!existingIds.has(service.id))];
}

async function catalogCollection(){
  const mongoUri=process.env.MONGODB_URI;
  if(!mongoUri||Date.now()<mongoUnavailableUntil)return undefined;
  if(!catalogClient)catalogClient=new MongoClient(mongoUri,{serverSelectionTimeoutMS:3000,connectTimeoutMS:3000});
  try{await catalogClient.connect();return catalogClient.db().collection<ServiceCatalogItem & {_id:string}>('service_catalog')}catch{mongoUnavailableUntil=Date.now()+60000;return undefined}
}

export async function readServiceCatalog():Promise<ServiceCatalogItem[]>{
  try{const collection=await catalogCollection();if(collection){const rows=await collection.find({_id:{$ne:'__meta'}}).sort({name:1}).toArray();if(rows.length)return addMissingBuiltInServices(rows.map(({_id,...row})=>row))}}catch(error){logServerError('Mongo service catalog fallback',error)}
  try{const rows=JSON.parse(await readFile(catalogFile,'utf8'));return Array.isArray(rows)&&rows.length?addMissingBuiltInServices(rows):defaultServiceCatalog}catch{return defaultServiceCatalog}
}

export async function saveServiceCatalog(rows:ServiceCatalogItem[]):Promise<ServiceCatalogItem[]>{
  try{const collection=await catalogCollection();if(collection){await collection.deleteMany({});if(rows.length)await collection.insertMany(rows.map(row=>({...row,_id:row.id})));return rows}}catch(error){logServerError('Mongo service catalog write fallback',error)}
  await mkdir(path.dirname(catalogFile),{recursive:true});await writeFile(catalogFile,JSON.stringify(rows,null,2),'utf8');return rows;
}

export function activeServiceCatalog(rows:ServiceCatalogItem[]):ServiceCatalogItem[]{
  return rows.filter(service=>service.active).map(service=>({...service,subServices:service.subServices.filter(item=>item.active).map(item=>({...item,children:item.children.filter(child=>child.active).map(child=>({...child,plans:child.plans.filter(plan=>plan.active)}))}))}));
}
