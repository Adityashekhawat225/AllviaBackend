import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {logServerError} from './server-log';

export type AppSettings = {
  id: 'general';
  brandName: string;
  tagline: string;
  supportEmail: string;
  supportPhone: string;
  websiteUrl: string;
  defaultState: string;
  defaultCity: string;
  currency: string;
  timezone: string;
  bookingStartHour: number;
  bookingEndHour: number;
  bookingNotice: string;
  notifications: {
    newBooking: boolean;
    bookingStatus: boolean;
    lowCoverage: boolean;
    weeklyDigest: boolean;
  };
  updatedAt: string;
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  id: 'general',
  brandName: 'Allvia',
  tagline: 'Thoughtful services for real life.',
  supportEmail: 'careallvia@gmail.com',
  supportPhone: '+91 90000 00000',
  websiteUrl: 'http://localhost:3000',
  defaultState: 'Rajasthan',
  defaultCity: 'Jaipur',
  currency: 'INR',
  timezone: 'Asia/Kolkata',
  bookingStartHour: 7,
  bookingEndHour: 21,
  bookingNotice: 'Our team will call to confirm the professional and final scope before work begins.',
  notifications: {
    newBooking: true,
    bookingStatus: true,
    lowCoverage: true,
    weeklyDigest: false,
  },
  updatedAt: new Date(0).toISOString(),
};

const settingsFile = path.resolve(process.cwd(), 'data/settings.json');
let settingsClient: MongoClient | undefined;
let mongoUnavailableUntil = 0;

function text(value: unknown, fallback: string, max = 180) {
  const result = typeof value === 'string' ? value.trim().slice(0, max) : '';
  return result || fallback;
}

function hour(value: unknown, fallback: number) {
  const result = Number(value);
  return Number.isInteger(result) && result >= 0 && result <= 23 ? result : fallback;
}

export function sanitiseAppSettings(value: Partial<AppSettings> | undefined): AppSettings {
  const input = value || {};
  const notifications = (input.notifications || {}) as Partial<AppSettings['notifications']>;
  const start = hour(input.bookingStartHour, DEFAULT_APP_SETTINGS.bookingStartHour);
  const endCandidate = hour(input.bookingEndHour, DEFAULT_APP_SETTINGS.bookingEndHour);
  const end = endCandidate > start ? endCandidate : DEFAULT_APP_SETTINGS.bookingEndHour;
  const brandName = text(input.brandName, DEFAULT_APP_SETTINGS.brandName, 60).replaceAll('My App', 'Allvia').replaceAll('MY APP', 'ALLVIA');
  return {
    id: 'general',
    brandName,
    tagline: text(input.tagline, DEFAULT_APP_SETTINGS.tagline, 140),
    supportEmail: text(input.supportEmail, DEFAULT_APP_SETTINGS.supportEmail, 120),
    supportPhone: text(input.supportPhone, DEFAULT_APP_SETTINGS.supportPhone, 30),
    websiteUrl: text(input.websiteUrl, DEFAULT_APP_SETTINGS.websiteUrl, 180),
    defaultState: text(input.defaultState, DEFAULT_APP_SETTINGS.defaultState, 50),
    defaultCity: text(input.defaultCity, DEFAULT_APP_SETTINGS.defaultCity, 50),
    currency: text(input.currency, DEFAULT_APP_SETTINGS.currency, 8).toUpperCase(),
    timezone: text(input.timezone, DEFAULT_APP_SETTINGS.timezone, 60),
    bookingStartHour: start,
    bookingEndHour: end,
    bookingNotice: text(input.bookingNotice, DEFAULT_APP_SETTINGS.bookingNotice, 240),
    notifications: {
      newBooking: notifications.newBooking !== false,
      bookingStatus: notifications.bookingStatus !== false,
      lowCoverage: notifications.lowCoverage !== false,
      weeklyDigest: notifications.weeklyDigest === true,
    },
    updatedAt: new Date().toISOString(),
  };
}

async function collection() {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri || Date.now() < mongoUnavailableUntil) return undefined;
  if (!settingsClient) settingsClient = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 3000, connectTimeoutMS: 3000 });
  try {
    await settingsClient.connect();
    return settingsClient.db().collection<AppSettings & {_id: string}>('app_settings');
  } catch {
    mongoUnavailableUntil = Date.now() + 60000;
    return undefined;
  }
}

export async function readAppSettings(): Promise<AppSettings> {
  try {
    const settings = await collection();
    if (settings) {
      const stored = await settings.findOne({ _id: 'app-settings-general' });
      if (stored) {
        const {_id, ...value} = stored;
        return sanitiseAppSettings(value);
      }
    }
  } catch (error) {
    logServerError('Mongo app settings read fallback', error);
  }
  try {
    const value = JSON.parse(await readFile(settingsFile, 'utf8')) as Partial<AppSettings>;
    return sanitiseAppSettings(value);
  } catch {
    return {...DEFAULT_APP_SETTINGS, notifications: {...DEFAULT_APP_SETTINGS.notifications}};
  }
}

export async function saveAppSettings(value: Partial<AppSettings>) {
  const next = sanitiseAppSettings(value);
  try {
    const settings = await collection();
    if (settings) {
      await settings.replaceOne({_id: 'app-settings-general'}, {...next, _id: 'app-settings-general'} as any, {upsert: true});
      return next;
    }
  } catch (error) {
    logServerError('Mongo app settings write fallback', error);
  }
  await mkdir(path.dirname(settingsFile), {recursive: true});
  await writeFile(settingsFile, JSON.stringify(next, null, 2), 'utf8');
  return next;
}
