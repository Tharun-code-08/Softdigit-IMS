-- A newly generated tenant UUID has no historical tenant-owned objects. Existing
-- tenants deliberately receive no marker: their physical storage must be scanned.
CREATE FUNCTION initialize_new_tenant_storage_baseline() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO company_settings(id,company_id,key,value,created_at,updated_at)
 VALUES(gen_random_uuid(),NEW.id,'storage-ledger-backfill-v1',json_build_object('state','COMPLETE','origin','NEW_TENANT','initializedAt',CURRENT_TIMESTAMP)::text,now(),now());
 RETURN NEW;
END $$;
CREATE TRIGGER initialize_new_tenant_storage_baseline AFTER INSERT ON companies
 FOR EACH ROW EXECUTE FUNCTION initialize_new_tenant_storage_baseline();
