// =============================================================================
// Edge Function « label-read » : lecture automatique de l'étiquette du contrôle hayon
// (kind « tailgate »), du contrôle technique (kind « technical_inspection » : échéance, VIN, marque et modèle)
// ou d'un permis de conduire (kind « driving_license » : recto et verso, identité et catégories),
// ou d'une carte grise (kind « registration_card » : fiche d'un véhicule de la flotte).
//
// Appelée par la fiche OR du technicien juste après la photo, ou par le comptoir de location
// après le scan du permis (réglage « Lecture automatique des étiquettes » activé par la direction). La photo est relue dans le stockage avec les
// droits de l'appelant, puis envoyée à l'assistant Claude qui renvoie ce qu'il a lu (JSON
// imposé). Le technicien vérifie avant d'enregistrer.
// Clé de l'assistant : secret ANTHROPIC_API_KEY du projet (sans clé : lecture indisponible).
// =============================================================================
import '@supabase/functions-js/edge-runtime.d.ts';
import Anthropic from '@anthropic-ai/sdk';
import { withSupabase } from '@supabase/server';
import { z } from 'zod';
import { ObjectStorage, storageConfigFromEnv } from '../_shared/storage.ts';
import { releaseUsage, reserveUsage } from '../_shared/usage.ts';
import { sourceBlock } from './source.ts';
import {
  INSPECTION_READING_SCHEMA,
  inspectionReadingPrompt,
  validPlate,
  validVin,
  vehicleText,
} from './inspection-reading.ts';
import {
  checkedLicense,
  LICENSE_CATEGORIES,
  LICENSE_READING_SCHEMA,
  licenseReadingPrompt,
} from './license-reading.ts';
import {
  nextDueMonth,
  TAILGATE_READING_SCHEMA,
  tailgateReadingPrompt,
  validDate,
  validMonth,
} from './reading.ts';
import {
  checkedRegistration,
  REGISTRATION_READING_SCHEMA,
  registrationReadingPrompt,
} from './registration-reading.ts';

z.config(z.locales.fr());

/** Lectures par personne sur 24 h : bien au-dessus d'une journée d'atelier, borne le coût. */
const DAILY_LIMIT = 80;

const requestSchema = z.object({
  file_id: z.guid(),
  kind: z.enum(['tailgate', 'technical_inspection', 'driving_license', 'registration_card']),
  // Verso du permis (kind « driving_license »)
  verso_file_id: z.guid().optional(),
});

const tailgateSchema = z.object({
  due_month: z.string(),
  last_control_month: z.string(),
  label_text: z.string().max(500),
  confidence: z.enum(['haute', 'moyenne', 'faible']),
});

const readingSchema = z.object({
  last_control_date: z.string(),
  next_due_date: z.string(),
  label_text: z.string().max(500),
  confidence: z.enum(['haute', 'moyenne', 'faible']),
  vin: z.string().max(100).optional(),
  plate: z.string().max(40).optional(),
  brand: z.string().max(200).optional(),
  model: z.string().max(200).optional(),
});

const licenseSchema = z.object({
  civility: z.enum(['M.', 'Mme', '']).catch(''),
  last_name: z.string().max(100),
  first_name: z.string().max(100),
  birth_date: z.string(),
  birth_place: z.string().max(100),
  license_number: z.string().max(40),
  issued_on: z.string(),
  valid_until: z.string(),
  categories: z.array(z.enum(LICENSE_CATEGORIES)).max(20),
  confidence: z.enum(['haute', 'moyenne', 'faible']),
});

const registrationSchema = z.object({
  plate: z.string().max(40),
  first_registration: z.string(),
  brand: z.string().max(80),
  model: z.string().max(120),
  vin: z.string().max(100),
  genre: z.string().max(20),
  energy: z.string().max(20),
  confidence: z.enum(['haute', 'moyenne', 'faible']),
});

const json = (status: number, body: unknown) => Response.json(body, { status });
const fail = (status: number, error: string) => json(status, { error });

const storageConfig = storageConfigFromEnv((name) => Deno.env.get(name));
const storage = storageConfig ? new ObjectStorage(storageConfig) : null;
const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
const claude = apiKey ? new Anthropic({ apiKey }) : null;

/** Date du jour à Paris (AAAA-MM-JJ), comme l'atelier. */
const parisToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());

/** Base64 d'une image (par blocs : pas de dépassement de pile sur les grosses photos). */
function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    if (req.method !== 'POST') return fail(405, 'Méthode non autorisée');
    if (!storage) return fail(503, 'Stockage des fichiers non configuré');
    if (!claude) return fail(503, 'Lecture automatique non configurée : saisis la date à la main');

    const userId = ctx.userClaims?.id;
    if (!userId) return fail(401, 'Session expirée : reconnecte-toi');

    const parsed = requestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return fail(400, 'Requête invalide');

    // Réglage de la direction
    const { data: settings } = await ctx.supabase.from('app_settings').select('label_scan_enabled')
      .maybeSingle();
    if (!settings?.label_scan_enabled) return fail(409, 'Lecture automatique désactivée dans les réglages');

    const license = parsed.data.kind === 'driving_license';
    if (license && !parsed.data.verso_file_id) return fail(400, 'Photographie aussi le verso du permis');

    // Photos lues avec les droits de l'appelant : seules celles qu'il peut voir
    const images = [];
    for (const id of license ? [parsed.data.file_id, parsed.data.verso_file_id] : [parsed.data.file_id]) {
      const { data: file, error } = await ctx.supabase
        .from('files')
        .select('bucket, storage_key, mime_type')
        .eq('id', id ?? '')
        .is('deleted_at', null)
        .not('uploaded_at', 'is', null)
        .maybeSingle();
      if (error || !file) return fail(404, 'Photo introuvable');
      if (!sourceBlock(file.mime_type, '')) {
        return fail(400, 'Format non pris en charge : photo (JPEG, PNG, WebP) ou PDF');
      }
      const bytes = await storage.get(file.bucket, file.storage_key);
      if (!bytes) return fail(404, 'Photo introuvable');
      images.push(sourceBlock(file.mime_type, toBase64(bytes))!);
    }

    const today = parisToday();
    const inspection = parsed.data.kind === 'technical_inspection';
    const registration = parsed.data.kind === 'registration_card';
    const document = license
      ? 'Permis'
      : inspection
      ? 'Contrôle technique'
      : registration
      ? 'Carte grise'
      : 'Étiquette';
    const schema = license
      ? LICENSE_READING_SCHEMA
      : inspection
      ? INSPECTION_READING_SCHEMA
      : registration
      ? REGISTRATION_READING_SCHEMA
      : TAILGATE_READING_SCHEMA;
    const prompt = license
      ? licenseReadingPrompt(today)
      : inspection
      ? inspectionReadingPrompt(today)
      : registration
      ? registrationReadingPrompt(today)
      : tailgateReadingPrompt(today);
    const manual = license || registration
      ? 'complète les champs à la main'
      : inspection
      ? 'saisis la date à la main'
      : 'choisis le mois à la main';
    const reservation = await reserveUsage(ctx.supabaseAdmin, 'label_read', userId, DAILY_LIMIT);
    if (!reservation) return fail(429, `Limite de ${DAILY_LIMIT} lectures par jour atteinte : ${manual}`);
    let message;
    try {
      message = await claude.beta.messages.create({
        // Sonnet : lecture de texte sur photo, deux fois moins cher qu'Opus (0,02 $ par photo environ)
        model: 'claude-sonnet-5-5',
        max_tokens: 16000,
        // Refus de l'assistant : nouvelle tentative automatique sur le modèle recommandé
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low', format: { type: 'json_schema', schema } },
        messages: [{ role: 'user', content: [...images, { type: 'text', text: prompt }] }],
      });
    } catch (err) {
      await releaseUsage(ctx.supabaseAdmin, reservation);
      if (err instanceof Anthropic.RateLimitError) return fail(503, 'Assistant de lecture occupé : réessaie');
      if (err instanceof Anthropic.APIError) {
        console.error('label-read', err.status, err.message);
        return fail(502, `Lecture impossible pour le moment : ${manual}`);
      }
      throw err;
    }

    const unreadable = `${document} illisible : ${manual}`;
    if (message.stop_reason === 'refusal' || message.stop_reason === 'max_tokens') {
      return fail(422, unreadable);
    }
    const text = message.content.find((block) => block.type === 'text');
    const raw = text?.type === 'text' ? text.text : '';

    if (license) {
      try {
        return json(200, checkedLicense(licenseSchema.parse(JSON.parse(raw)), today));
      } catch {
        return fail(422, unreadable);
      }
    }
    if (registration) {
      try {
        return json(200, checkedRegistration(registrationSchema.parse(JSON.parse(raw)), today));
      } catch {
        return fail(422, unreadable);
      }
    }

    if (!inspection) {
      // Hayon : mois et année seulement, au format MMAAAA
      try {
        const tailgate = tailgateSchema.parse(JSON.parse(raw));
        return json(200, {
          due_month: nextDueMonth(tailgate, today),
          last_control_month: validMonth(tailgate.last_control_month, today),
          label_text: tailgate.label_text.trim(),
          confidence: tailgate.confidence,
        });
      } catch {
        return fail(422, unreadable);
      }
    }

    let reading;
    try {
      reading = readingSchema.parse(JSON.parse(raw));
    } catch {
      return fail(422, unreadable);
    }

    // Procès-verbal du contrôle technique : échéance, VIN, immatriculation, marque et modèle
    return json(200, {
      next_due_date: validDate(reading.next_due_date, today),
      last_control_date: validDate(reading.last_control_date, today),
      vin: validVin(reading.vin ?? ''),
      plate: validPlate(reading.plate ?? ''),
      brand: vehicleText(reading.brand),
      model: vehicleText(reading.model),
      label_text: reading.label_text.trim(),
      confidence: reading.confidence,
    });
  }),
};
