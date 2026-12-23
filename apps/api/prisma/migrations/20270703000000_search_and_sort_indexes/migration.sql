-- Indexes for the columns lists and searches sort or filter by. Each starts with the tenant or parent
-- column the query filters on, which is also the only kind row-level security lets PostgreSQL use:
-- ILIKE is not leakproof, so a trigram index would be ignored for the app's (non-superuser) role.
-- Additive only. Plain CREATE INDEX blocks writes to a table while it builds: deploy in a quiet hour if tables are large.

-- CreateIndex
CREATE INDEX "companies_company_name_idx" ON "companies"("company_name");

-- CreateIndex
CREATE INDEX "companies_trial_ends_at_idx" ON "companies"("trial_ends_at");

-- CreateIndex
CREATE INDEX "companies_subscription_ends_at_idx" ON "companies"("subscription_ends_at");

-- CreateIndex
CREATE INDEX "companies_created_at_idx" ON "companies"("created_at");

-- CreateIndex
CREATE INDEX "tenant_operations_company_id_queued_at_idx" ON "tenant_operations"("company_id", "queued_at");

-- CreateIndex
CREATE INDEX "tenant_storage_objects_company_id_allocated_bytes_idx" ON "tenant_storage_objects"("company_id", "allocated_bytes");

-- CreateIndex
CREATE INDEX "tenant_usage_alerts_company_id_period_start_idx" ON "tenant_usage_alerts"("company_id", "period_start");

-- CreateIndex
CREATE INDEX "media_assets_company_id_version_idx" ON "media_assets"("company_id", "version");

-- CreateIndex
CREATE INDEX "shops_company_id_shop_name_idx" ON "shops"("company_id", "shop_name");

-- CreateIndex
CREATE INDEX "shops_company_id_created_at_idx" ON "shops"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "subscription_payments_company_id_consumed_at_idx" ON "subscription_payments"("company_id", "consumed_at");

-- CreateIndex
CREATE INDEX "subscription_payments_company_id_created_at_idx" ON "subscription_payments"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "subscription_payments_company_id_verified_at_idx" ON "subscription_payments"("company_id", "verified_at");

-- CreateIndex
CREATE INDEX "company_feature_grants_company_id_created_at_idx" ON "company_feature_grants"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "company_feature_grants_company_id_ends_at_idx" ON "company_feature_grants"("company_id", "ends_at");

-- CreateIndex
CREATE INDEX "sales_leads_name_idx" ON "sales_leads"("name");

-- CreateIndex
CREATE INDEX "sales_leads_business_name_idx" ON "sales_leads"("business_name");

-- CreateIndex
CREATE INDEX "sales_leads_email_idx" ON "sales_leads"("email");

-- CreateIndex
CREATE INDEX "sales_leads_phone_idx" ON "sales_leads"("phone");

-- CreateIndex
CREATE INDEX "sales_leads_follow_up_on_idx" ON "sales_leads"("follow_up_on");

-- CreateIndex
CREATE INDEX "subscription_coupons_created_at_idx" ON "subscription_coupons"("created_at");

-- CreateIndex
CREATE INDEX "password_reset_requests_user_id_created_at_idx" ON "password_reset_requests"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "auth_challenges_user_id_created_at_idx" ON "auth_challenges"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "users_shop_id_last_login_at_idx" ON "users"("shop_id", "last_login_at");

-- CreateIndex
CREATE INDEX "users_shop_id_created_at_idx" ON "users"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "users_shop_id_name_idx" ON "users"("shop_id", "name");

-- CreateIndex
CREATE INDEX "users_shop_id_locked_until_idx" ON "users"("shop_id", "locked_until");

-- CreateIndex
CREATE INDEX "signup_intents_user_id_created_at_idx" ON "signup_intents"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "email_suppressions_updated_at_idx" ON "email_suppressions"("updated_at");

-- CreateIndex
CREATE INDEX "user_consents_user_id_accepted_at_idx" ON "user_consents"("user_id", "accepted_at");

-- CreateIndex
CREATE INDEX "signup_surveys_user_id_created_at_idx" ON "signup_surveys"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "phone_verifications_user_id_expires_at_idx" ON "phone_verifications"("user_id", "expires_at");

-- CreateIndex
CREATE INDEX "sessions_user_id_created_at_idx" ON "sessions"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "sessions_user_id_last_seen_at_idx" ON "sessions"("user_id", "last_seen_at");

-- CreateIndex
CREATE INDEX "report_saved_filters_user_id_created_at_idx" ON "report_saved_filters"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "products_company_id_updated_at_idx" ON "products"("company_id", "updated_at");

-- CreateIndex
CREATE INDEX "products_company_id_created_at_idx" ON "products"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "product_barcodes_product_id_created_at_idx" ON "product_barcodes"("product_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_count_sessions_company_id_created_at_idx" ON "stock_count_sessions"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_count_recounts_session_id_sent_back_at_idx" ON "stock_count_recounts"("session_id", "sent_back_at");

-- CreateIndex
CREATE INDEX "product_plants_shop_id_created_at_idx" ON "product_plants"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "suppliers_company_id_tax_id_idx" ON "suppliers"("company_id", "tax_id");

-- CreateIndex
CREATE INDEX "suppliers_company_id_created_at_idx" ON "suppliers"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "supplier_bank_accounts_supplier_id_created_at_idx" ON "supplier_bank_accounts"("supplier_id", "created_at");

-- CreateIndex
CREATE INDEX "rfq_header_shop_id_deadline_idx" ON "rfq_header"("shop_id", "deadline");

-- CreateIndex
CREATE INDEX "rfq_header_shop_id_created_at_idx" ON "rfq_header"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "rfq_header_shop_id_posted_at_idx" ON "rfq_header"("shop_id", "posted_at");

-- CreateIndex
CREATE INDEX "rfq_suppliers_supplier_id_created_at_idx" ON "rfq_suppliers"("supplier_id", "created_at");

-- CreateIndex
CREATE INDEX "rfq_items_rfq_header_id_created_at_idx" ON "rfq_items"("rfq_header_id", "created_at");

-- CreateIndex
CREATE INDEX "contract_header_shop_id_end_date_idx" ON "contract_header"("shop_id", "end_date");

-- CreateIndex
CREATE INDEX "contract_header_shop_id_created_at_idx" ON "contract_header"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "supplier_quote_header_shop_id_created_at_idx" ON "supplier_quote_header"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "goods_receipt_header_shop_id_created_at_idx" ON "goods_receipt_header"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "goods_receipt_header_shop_id_supplier_name_idx" ON "goods_receipt_header"("shop_id", "supplier_name");

-- CreateIndex
CREATE INDEX "goods_receipt_header_shop_id_supplier_ref_idx" ON "goods_receipt_header"("shop_id", "supplier_ref");

-- CreateIndex
CREATE INDEX "goods_receipt_header_shop_id_posted_at_idx" ON "goods_receipt_header"("shop_id", "posted_at");

-- CreateIndex
CREATE INDEX "goods_issue_header_shop_id_created_at_idx" ON "goods_issue_header"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "goods_issue_header_shop_id_issue_reason_idx" ON "goods_issue_header"("shop_id", "issue_reason");

-- CreateIndex
CREATE INDEX "goods_issue_items_gi_header_id_created_at_idx" ON "goods_issue_items"("gi_header_id", "created_at");

-- CreateIndex
CREATE INDEX "damaged_stock_shop_id_created_at_idx" ON "damaged_stock"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "purchase_order_header_shop_id_created_at_idx" ON "purchase_order_header"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "purchase_order_header_shop_id_supplier_idx" ON "purchase_order_header"("shop_id", "supplier");

-- CreateIndex
CREATE INDEX "purchase_order_header_shop_id_one_time_supplier_name_idx" ON "purchase_order_header"("shop_id", "one_time_supplier_name");

-- CreateIndex
CREATE INDEX "stock_ledger_shop_id_created_at_idx" ON "stock_ledger"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_ledger_shop_id_transaction_ref_idx" ON "stock_ledger"("shop_id", "transaction_ref");

-- CreateIndex
CREATE INDEX "stock_summary_shop_id_updated_at_idx" ON "stock_summary"("shop_id", "updated_at");

-- CreateIndex
CREATE INDEX "system_settings_updated_at_idx" ON "system_settings"("updated_at");

-- CreateIndex
CREATE INDEX "email_delivery_log_company_id_sent_at_idx" ON "email_delivery_log"("company_id", "sent_at");

-- CreateIndex
CREATE INDEX "document_email_outbox_company_id_processing_at_idx" ON "document_email_outbox"("company_id", "processing_at");

-- CreateIndex
CREATE INDEX "document_email_outbox_company_id_updated_at_idx" ON "document_email_outbox"("company_id", "updated_at");

-- CreateIndex
CREATE INDEX "document_email_outbox_company_id_recipient_idx" ON "document_email_outbox"("company_id", "recipient");

-- CreateIndex
CREATE INDEX "document_email_outbox_company_id_document_number_idx" ON "document_email_outbox"("company_id", "document_number");

-- CreateIndex
CREATE INDEX "email_sender_domains_company_id_ses_checked_at_idx" ON "email_sender_domains"("company_id", "ses_checked_at");

-- CreateIndex
CREATE INDEX "email_sender_identities_company_id_created_at_idx" ON "email_sender_identities"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "email_sender_verifications_sender_id_created_at_idx" ON "email_sender_verifications"("sender_id", "created_at");

-- CreateIndex
CREATE INDEX "workspace_mail_addresses_company_id_status_idx" ON "workspace_mail_addresses"("company_id", "status");

-- CreateIndex
CREATE INDEX "workspace_mail_addresses_company_id_created_at_idx" ON "workspace_mail_addresses"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "mail_attachments_company_id_created_at_idx" ON "mail_attachments"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "customers_shop_id_phone_idx" ON "customers"("shop_id", "phone");

-- CreateIndex
CREATE INDEX "sales_quote_header_shop_id_created_at_idx" ON "sales_quote_header"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "sales_order_header_shop_id_created_at_idx" ON "sales_order_header"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "sales_order_items_so_header_id_created_at_idx" ON "sales_order_items"("so_header_id", "created_at");

-- CreateIndex
CREATE INDEX "invoice_header_shop_id_updated_at_idx" ON "invoice_header"("shop_id", "updated_at");

-- CreateIndex
CREATE INDEX "invoice_header_shop_id_due_date_idx" ON "invoice_header"("shop_id", "due_date");

-- CreateIndex
CREATE INDEX "invoice_header_shop_id_created_at_idx" ON "invoice_header"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "invoice_header_shop_id_walk_in_name_idx" ON "invoice_header"("shop_id", "walk_in_name");

-- CreateIndex
CREATE INDEX "invoice_header_shop_id_walk_in_phone_idx" ON "invoice_header"("shop_id", "walk_in_phone");

-- CreateIndex
CREATE INDEX "invoice_items_invoice_id_line_no_idx" ON "invoice_items"("invoice_id", "line_no");

-- CreateIndex
CREATE INDEX "payment_receipts_shop_id_created_at_idx" ON "payment_receipts"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "eway_bills_shop_id_valid_upto_idx" ON "eway_bills"("shop_id", "valid_upto");

-- CreateIndex
CREATE INDEX "eway_bills_shop_id_created_at_idx" ON "eway_bills"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "eway_bill_items_eway_bill_id_product_name_idx" ON "eway_bill_items"("eway_bill_id", "product_name");

-- CreateIndex
CREATE INDEX "platform_ops_alerts_last_paged_at_idx" ON "platform_ops_alerts"("last_paged_at");

-- CreateIndex
CREATE INDEX "platform_incidents_resolved_at_idx" ON "platform_incidents"("resolved_at");

-- CreateIndex
CREATE INDEX "customer_returns_shop_id_created_at_idx" ON "customer_returns"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "supplier_returns_shop_id_created_at_idx" ON "supplier_returns"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "supplier_return_images_return_id_created_at_idx" ON "supplier_return_images"("return_id", "created_at");

-- CreateIndex
CREATE INDEX "credit_notes_shop_id_created_at_idx" ON "credit_notes"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "po_cancel_verifications_user_id_created_at_idx" ON "po_cancel_verifications"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "supplier_bill_header_shop_id_created_at_idx" ON "supplier_bill_header"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "supplier_bill_header_shop_id_due_date_idx" ON "supplier_bill_header"("shop_id", "due_date");

-- CreateIndex
CREATE INDEX "supplier_bill_header_shop_id_supplier_invoice_number_idx" ON "supplier_bill_header"("shop_id", "supplier_invoice_number");

-- CreateIndex
CREATE INDEX "supplier_bill_items_bill_header_id_line_no_idx" ON "supplier_bill_items"("bill_header_id", "line_no");

-- CreateIndex
CREATE INDEX "supplier_payments_shop_id_created_at_idx" ON "supplier_payments"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_transfer_header_from_shop_id_created_at_idx" ON "stock_transfer_header"("from_shop_id", "created_at");

-- CreateIndex
CREATE INDEX "approval_requests_company_id_document_number_idx" ON "approval_requests"("company_id", "document_number");

-- CreateIndex
CREATE INDEX "approval_requests_company_id_required_at_idx" ON "approval_requests"("company_id", "required_at");

-- CreateIndex
CREATE INDEX "approval_requests_company_id_updated_at_idx" ON "approval_requests"("company_id", "updated_at");

-- CreateIndex
CREATE INDEX "approval_comments_approval_id_created_at_idx" ON "approval_comments"("approval_id", "created_at");

-- CreateIndex
CREATE INDEX "support_sessions_company_id_activated_at_idx" ON "support_sessions"("company_id", "activated_at");

-- CreateIndex
CREATE INDEX "support_sessions_company_id_revoked_at_idx" ON "support_sessions"("company_id", "revoked_at");

-- CreateIndex
CREATE INDEX "support_sessions_company_id_starts_at_idx" ON "support_sessions"("company_id", "starts_at");

-- CreateIndex
CREATE INDEX "support_sessions_company_id_created_at_idx" ON "support_sessions"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "document_registry_tenant_id_generated_at_idx" ON "document_registry"("tenant_id", "generated_at");

-- CreateIndex
CREATE INDEX "whatsapp_message_templates_company_id_updated_at_idx" ON "whatsapp_message_templates"("company_id", "updated_at");

-- CreateIndex
CREATE INDEX "whatsapp_intake_senders_company_id_created_at_idx" ON "whatsapp_intake_senders"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "whatsapp_intake_documents_company_id_updated_at_idx" ON "whatsapp_intake_documents"("company_id", "updated_at");

-- CreateIndex
CREATE INDEX "user_channel_links_user_id_updated_at_idx" ON "user_channel_links"("user_id", "updated_at");

-- CreateIndex
CREATE INDEX "whatsapp_link_tokens_user_id_created_at_idx" ON "whatsapp_link_tokens"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "whatsapp_devices_user_id_linked_at_idx" ON "whatsapp_devices"("user_id", "linked_at");

-- CreateIndex
CREATE INDEX "conversations_company_id_created_at_idx" ON "conversations"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "ai_answer_cache_company_id_created_at_idx" ON "ai_answer_cache"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "ai_usage_logs_company_id_attempt_idx" ON "ai_usage_logs"("company_id", "attempt");

-- CreateIndex
CREATE INDEX "ai_usage_logs_company_id_round_idx" ON "ai_usage_logs"("company_id", "round");

-- CreateIndex
CREATE INDEX "ai_allowance_grants_company_id_created_at_idx" ON "ai_allowance_grants"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "followup_threads_company_id_updated_at_idx" ON "followup_threads"("company_id", "updated_at");

-- CreateIndex
CREATE INDEX "notification_policies_company_id_created_at_idx" ON "notification_policies"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "assistant_actions_company_id_created_at_idx" ON "assistant_actions"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "dispatch_batch_items_event_id_claimed_at_idx" ON "dispatch_batch_items"("event_id", "claimed_at");

-- CreateIndex
CREATE INDEX "dispatch_batch_items_event_id_created_at_idx" ON "dispatch_batch_items"("event_id", "created_at");

-- CreateIndex
CREATE INDEX "custom_field_definitions_company_id_sort_order_idx" ON "custom_field_definitions"("company_id", "sort_order");

-- CreateIndex
CREATE INDEX "industry_templates_owner_company_id_industry_idx" ON "industry_templates"("owner_company_id", "industry");

-- CreateIndex
CREATE INDEX "connector_executions_company_id_updated_at_idx" ON "connector_executions"("company_id", "updated_at");

-- CreateIndex
CREATE INDEX "integration_links_company_id_updated_at_idx" ON "integration_links"("company_id", "updated_at");

-- CreateIndex
CREATE INDEX "tenant_extensions_company_id_name_idx" ON "tenant_extensions"("company_id", "name");

-- CreateIndex
CREATE INDEX "extension_manifest_versions_tenant_extension_id_created_at_idx" ON "extension_manifest_versions"("tenant_extension_id", "created_at");

-- CreateIndex
CREATE INDEX "modes_of_payment_company_id_type_idx" ON "modes_of_payment"("company_id", "type");

-- CreateIndex
CREATE INDEX "fiscal_years_company_id_end_date_idx" ON "fiscal_years"("company_id", "end_date");

-- CreateIndex
CREATE INDEX "accounting_periods_company_id_end_date_idx" ON "accounting_periods"("company_id", "end_date");

-- CreateIndex
CREATE INDEX "product_categories_company_id_sort_order_idx" ON "product_categories"("company_id", "sort_order");

-- CreateIndex
CREATE INDEX "product_categories_company_id_name_idx" ON "product_categories"("company_id", "name");

-- CreateIndex
CREATE INDEX "accounting_dimensions_company_id_sort_order_idx" ON "accounting_dimensions"("company_id", "sort_order");

-- CreateIndex
CREATE INDEX "accounting_dimensions_company_id_created_at_idx" ON "accounting_dimensions"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "deferred_schedules_company_id_created_at_idx" ON "deferred_schedules"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "budgets_company_id_created_at_idx" ON "budgets"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "fx_revaluations_company_id_created_at_idx" ON "fx_revaluations"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "fx_revaluation_lines_revaluation_id_document_type_idx" ON "fx_revaluation_lines"("revaluation_id", "document_type");

-- CreateIndex
CREATE INDEX "fx_revaluation_lines_revaluation_id_document_number_idx" ON "fx_revaluation_lines"("revaluation_id", "document_number");

-- CreateIndex
CREATE INDEX "gl_vouchers_company_id_created_at_idx" ON "gl_vouchers"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "payment_entries_company_id_created_at_idx" ON "payment_entries"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "journal_entry_header_company_id_created_at_idx" ON "journal_entry_header"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "gstr2b_documents_import_id_document_date_idx" ON "gstr2b_documents"("import_id", "document_date");

-- CreateIndex
CREATE INDEX "gstr2b_documents_import_id_number_key_idx" ON "gstr2b_documents"("import_id", "number_key");

-- CreateIndex
CREATE INDEX "tenant_template_installations_company_id_published_at_idx" ON "tenant_template_installations"("company_id", "published_at");

-- CreateIndex
CREATE INDEX "import_jobs_company_id_completed_at_idx" ON "import_jobs"("company_id", "completed_at");

-- CreateIndex
CREATE INDEX "import_record_links_import_job_id_row_number_idx" ON "import_record_links"("import_job_id", "row_number");

-- CreateIndex
CREATE INDEX "import_mapping_profiles_company_id_updated_at_idx" ON "import_mapping_profiles"("company_id", "updated_at");

-- CreateIndex
CREATE INDEX "gst_registrations_company_id_created_at_idx" ON "gst_registrations"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "einvoice_documents_document_id_requested_at_idx" ON "einvoice_documents"("document_id", "requested_at");

-- CreateIndex
CREATE INDEX "company_bank_accounts_company_id_bank_name_idx" ON "company_bank_accounts"("company_id", "bank_name");

-- CreateIndex
CREATE INDEX "bank_transactions_bank_account_id_seq_idx" ON "bank_transactions"("bank_account_id", "seq");

-- CreateIndex
CREATE INDEX "bank_reconciliation_matches_bank_transaction_id_created_at_idx" ON "bank_reconciliation_matches"("bank_transaction_id", "created_at");

-- CreateIndex
CREATE INDEX "bank_reconciliation_matches_bank_transaction_id_cleared_on_idx" ON "bank_reconciliation_matches"("bank_transaction_id", "cleared_on");

-- CreateIndex
CREATE INDEX "bank_matching_rules_company_id_priority_idx" ON "bank_matching_rules"("company_id", "priority");

-- CreateIndex
CREATE INDEX "bank_matching_rules_company_id_created_at_idx" ON "bank_matching_rules"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "cheque_print_templates_company_id_name_idx" ON "cheque_print_templates"("company_id", "name");

-- CreateIndex
CREATE INDEX "bank_guarantees_company_id_created_at_idx" ON "bank_guarantees"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "item_tax_templates_company_id_gst_rate_idx" ON "item_tax_templates"("company_id", "gst_rate");

-- CreateIndex
CREATE INDEX "tax_rules_company_id_created_at_idx" ON "tax_rules"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "lower_deduction_certificates_company_id_valid_from_idx" ON "lower_deduction_certificates"("company_id", "valid_from");

-- CreateIndex
CREATE INDEX "lower_deduction_certificates_company_id_valid_to_idx" ON "lower_deduction_certificates"("company_id", "valid_to");

-- CreateIndex
CREATE INDEX "company_memberships_company_id_last_used_at_idx" ON "company_memberships"("company_id", "last_used_at");

-- CreateIndex
CREATE INDEX "company_memberships_company_id_joined_at_idx" ON "company_memberships"("company_id", "joined_at");

-- CreateIndex
CREATE INDEX "tds_challans_company_id_created_at_idx" ON "tds_challans"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "tds_challans_company_id_challan_serial_idx" ON "tds_challans"("company_id", "challan_serial");

-- CreateIndex
CREATE INDEX "employees_company_id_email_idx" ON "employees"("company_id", "email");

-- CreateIndex
CREATE INDEX "employees_company_id_phone_idx" ON "employees"("company_id", "phone");

-- CreateIndex
CREATE INDEX "salary_components_company_id_type_idx" ON "salary_components"("company_id", "type");

-- CreateIndex
CREATE INDEX "salary_components_company_id_name_idx" ON "salary_components"("company_id", "name");

-- CreateIndex
CREATE INDEX "payslip_lines_payslip_id_type_idx" ON "payslip_lines"("payslip_id", "type");

-- CreateIndex
CREATE INDEX "party_addresses_company_id_label_idx" ON "party_addresses"("company_id", "label");

-- CreateIndex
CREATE INDEX "party_contacts_company_id_name_idx" ON "party_contacts"("company_id", "name");

-- CreateIndex
CREATE INDEX "product_uoms_company_id_factor_idx" ON "product_uoms"("company_id", "factor");

-- CreateIndex
CREATE INDEX "product_attribute_values_company_id_sort_order_idx" ON "product_attribute_values"("company_id", "sort_order");

-- CreateIndex
CREATE INDEX "pos_shifts_shop_id_opened_at_idx" ON "pos_shifts"("shop_id", "opened_at");

-- CreateIndex
CREATE INDEX "item_prices_company_id_valid_from_idx" ON "item_prices"("company_id", "valid_from");

-- CreateIndex
CREATE INDEX "pricing_rules_company_id_priority_idx" ON "pricing_rules"("company_id", "priority");

-- CreateIndex
CREATE INDEX "pricing_rules_company_id_name_idx" ON "pricing_rules"("company_id", "name");

-- CreateIndex
CREATE INDEX "material_requests_shop_id_created_at_idx" ON "material_requests"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "landed_cost_vouchers_shop_id_created_at_idx" ON "landed_cost_vouchers"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_reservations_company_id_created_at_idx" ON "stock_reservations"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "delivery_notes_shop_id_created_at_idx" ON "delivery_notes"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_repost_requests_company_id_created_at_idx" ON "stock_repost_requests"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "serial_numbers_company_id_updated_at_idx" ON "serial_numbers"("company_id", "updated_at");

-- CreateIndex
CREATE INDEX "api_keys_company_id_created_at_idx" ON "api_keys"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "api_keys_company_id_expires_at_idx" ON "api_keys"("company_id", "expires_at");

-- CreateIndex
CREATE INDEX "api_keys_company_id_last_used_at_idx" ON "api_keys"("company_id", "last_used_at");

-- CreateIndex
CREATE INDEX "webhook_endpoints_company_id_created_at_idx" ON "webhook_endpoints"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "support_conversations_company_id_first_response_due_at_idx" ON "support_conversations"("company_id", "first_response_due_at");

-- CreateIndex
CREATE INDEX "support_conversations_company_id_resolved_at_idx" ON "support_conversations"("company_id", "resolved_at");

-- CreateIndex
CREATE INDEX "support_conversations_company_id_customer_read_at_idx" ON "support_conversations"("company_id", "customer_read_at");

-- CreateIndex
CREATE INDEX "support_conversations_company_id_overdue_notified_at_idx" ON "support_conversations"("company_id", "overdue_notified_at");

-- CreateIndex
CREATE INDEX "support_teams_sort_order_idx" ON "support_teams"("sort_order");

-- CreateIndex
CREATE INDEX "support_help_articles_sort_order_idx" ON "support_help_articles"("sort_order");

-- CreateIndex
CREATE INDEX "support_help_articles_updated_at_idx" ON "support_help_articles"("updated_at");

