-- Apply to the CRM database before deploying the Robin JR category selector.
alter type public.crm_lead_type add value if not exists 'Robin JR';
