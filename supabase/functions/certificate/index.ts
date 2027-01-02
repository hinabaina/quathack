import * as pdfLib from 'npm:pdf-lib@1.17.1';
import fontkit from 'npm:@pdf-lib/fontkit@1.1.1';
import { createHandler } from './handler.js';
import { buildCertificate } from './pdf.js';

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error('Missing ' + name);
  return value;
}

Deno.serve(createHandler({
  url: required('SUPABASE_URL'),
  anonKey: required('SUPABASE_ANON_KEY'),
  serviceKey: required('SUPABASE_SERVICE_ROLE_KEY'),
  build: (certificate) => buildCertificate({ pdfLib, fontkit, ...certificate }),
}));
