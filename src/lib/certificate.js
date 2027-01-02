import { supabase } from './supabase';

/** { kind: 'finalist' | 'participant', name } or null (supabase/migrations/20270112_certificates.sql). */
export const myCertificate = () => supabase.rpc('my_certificate');

/** A short-lived link that downloads the viewer's certificate (supabase/functions/certificate), or null on failure. */
export async function certificateUrl() {
  const { data, error } = await supabase.functions.invoke('certificate', { body: {} });
  return error ? null : data?.url || null;
}
