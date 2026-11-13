CREATE TABLE tenant_storage_objects (
 id uuid PRIMARY KEY,
 company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 key_hash text NOT NULL, storage_kind text NOT NULL, object_key text NOT NULL,
 allocated_bytes bigint NOT NULL CHECK(allocated_bytes>=0), expected_bytes bigint NOT NULL CHECK(expected_bytes>=0),
 checksum text NOT NULL, status text NOT NULL DEFAULT 'WRITING' CHECK(status IN ('WRITING','ACTIVE','DELETING','DELETED','RECOVERY')),
 operation_id uuid NOT NULL, updated_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT tenant_storage_objects_company_id_key_hash_key UNIQUE(company_id,key_hash)
);
CREATE INDEX tenant_storage_objects_company_id_status_idx ON tenant_storage_objects(company_id,status);
CREATE INDEX tenant_storage_objects_status_updated_at_idx ON tenant_storage_objects(status,updated_at);
ALTER TABLE tenant_storage_objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_storage_objects FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_storage_objects USING (
 current_setting('app.allow_unscoped_access',true)='true' OR company_id=NULLIF(current_setting('app.current_company_id',true),'')::uuid
) WITH CHECK (
 current_setting('app.allow_unscoped_access',true)='true' OR company_id=NULLIF(current_setting('app.current_company_id',true),'')::uuid
);
