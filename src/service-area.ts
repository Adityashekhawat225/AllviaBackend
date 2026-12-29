import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {logServerError} from './server-log';

export type ServiceAreaConfig = {
  id: 'jaipur';
  country: string;
  state: string;
  city: string;
  active: boolean;
  availablePinCodes: string[];
  pinCodes: string[];
  unavailableMessage: string;
  updatedAt: string;
};

export type ServiceLocationInput = {
  state?: unknown;
  city?: unknown;
  pincode?: unknown;
};

// Jaipur city and Jaipur-district PINs currently mapped to Jaipur by the
// India Post/AMFI city list. Admins can switch individual PINs off in the
// control centre without changing the checkout code.
export const JAIPUR_PIN_CODES = [
  '302001', '302002', '302003', '302004', '302005', '302006', '302011',
  '302012', '302013', '302015', '302016', '302017', '302018', '302019',
  '302020', '302021', '302022', '302023', '302024', '302025', '302026',
  '302027', '302028', '302029', '302031', '302032', '302033', '302034',
  '302036', '302037', '302038', '302039', '302040', '302041', '302042',
  '302043', '302045', '302051', '302052', '303001', '303002', '303005',
  '303006', '303007', '303008', '303009', '303010', '303012', '303103',
  '303104', '303109', '303119', '303120', '303121', '303122', '303123',
  '303124', '303301', '303305', '303328', '303329', '303331', '303338',
  '303339', '303601', '303602', '303603', '303604', '303701', '303702',
  '303704', '303706', '303712', '303801', '303802', '303803', '303804',
  '303805', '303806', '303807', '303901', '303903', '303904', '303905',
  '303908',
];

export const SERVICE_UNAVAILABLE_MESSAGE = 'Services are not available at this location. Allvia currently serves Jaipur, Rajasthan only.';

export const DEFAULT_SERVICE_AREA: ServiceAreaConfig = {
  id: 'jaipur',
  country: 'India',
  state: 'Rajasthan',
  city: 'Jaipur',
  active: true,
  availablePinCodes: [...JAIPUR_PIN_CODES],
  pinCodes: [...JAIPUR_PIN_CODES],
  unavailableMessage: SERVICE_UNAVAILABLE_MESSAGE,
  updatedAt: new Date(0).toISOString(),
};

const serviceAreaFile = path.resolve(process.cwd(), 'data/service-area.json');
let serviceAreaClient: MongoClient | undefined;
let mongoUnavailableUntil = 0;

function cleanPinCodes(value: unknown) {
  if (!Array.isArray(value)) return [...JAIPUR_PIN_CODES];
  return Array.from(new Set(value.map(pin => String(pin).replace(/\D/g, '').slice(0, 6)).filter(pin => /^[1-9][0-9]{5}$/.test(pin)))).sort();
}

function normaliseArea(value: unknown) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ');
}

export function sanitiseServiceArea(value: Partial<ServiceAreaConfig> | undefined): ServiceAreaConfig {
  const availablePinCodes = cleanPinCodes(value?.availablePinCodes || JAIPUR_PIN_CODES);
  const pinCodes = cleanPinCodes(value?.pinCodes || availablePinCodes).filter(pin => availablePinCodes.includes(pin));
  return {
    id: 'jaipur',
    country: 'India',
    state: 'Rajasthan',
    city: 'Jaipur',
    active: value?.active !== false,
    availablePinCodes,
    pinCodes,
    unavailableMessage: typeof value?.unavailableMessage === 'string' && value.unavailableMessage.trim().length > 10 ? value.unavailableMessage.trim() : SERVICE_UNAVAILABLE_MESSAGE,
    updatedAt: new Date().toISOString(),
  };
}

async function collection() {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri || Date.now() < mongoUnavailableUntil) return undefined;
  if (!serviceAreaClient) serviceAreaClient = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 3000, connectTimeoutMS: 3000 });
  try {
    await serviceAreaClient.connect();
    return serviceAreaClient.db().collection<ServiceAreaConfig & {_id: string}>('app_settings');
  } catch {
    mongoUnavailableUntil = Date.now() + 60000;
    return undefined;
  }
}

export async function readServiceArea(): Promise<ServiceAreaConfig> {
  try {
    const settings = await collection();
    if (settings) {
      const stored = await settings.findOne({ _id: 'service-area-jaipur' });
      if (stored) {
        const {_id, ...value} = stored;
        return sanitiseServiceArea(value);
      }
    }
  } catch (error) {
    logServerError('Mongo service area read fallback', error);
  }
  try {
    const value = JSON.parse(await readFile(serviceAreaFile, 'utf8')) as Partial<ServiceAreaConfig>;
    return sanitiseServiceArea(value);
  } catch {
    return {...DEFAULT_SERVICE_AREA, pinCodes: [...DEFAULT_SERVICE_AREA.pinCodes]};
  }
}

export async function saveServiceArea(value: Partial<ServiceAreaConfig>) {
  const next = sanitiseServiceArea(value);
  try {
    const settings = await collection();
    if (settings) {
      await settings.replaceOne({_id: 'service-area-jaipur'}, {...next, _id: 'service-area-jaipur'} as any, {upsert: true});
      return next;
    }
  } catch (error) {
    logServerError('Mongo service area write fallback', error);
  }
  await mkdir(path.dirname(serviceAreaFile), {recursive: true});
  await writeFile(serviceAreaFile, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export function serviceAreaCheck(location: ServiceLocationInput, config: ServiceAreaConfig) {
  const state = normaliseArea(location.state);
  const city = normaliseArea(location.city);
  const pincode = String(location.pincode || '').trim();
  const stateMatches = state === 'rajasthan' || state.includes('rajasthan');
  const cityMatches = city === 'jaipur' || city.startsWith('jaipur ' ) || city.includes(' jaipur ');
  const pinMatches = config.pinCodes.includes(pincode);
  const available = config.active && stateMatches && cityMatches && pinMatches;
  return {
    available,
    stateMatches,
    cityMatches,
    pinMatches,
    message: available ? '' : config.unavailableMessage || SERVICE_UNAVAILABLE_MESSAGE,
  };
}
