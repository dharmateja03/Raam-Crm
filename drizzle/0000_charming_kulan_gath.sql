CREATE TABLE "account" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"type" text DEFAULT 'BANK_CURRENT' NOT NULL,
	"rera_role" text DEFAULT 'NONE' NOT NULL,
	"site_id" integer,
	"opening_balance_paise" bigint DEFAULT 0 NOT NULL,
	"opening_date" text NOT NULL,
	"tally_ledger" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_name_unique" UNIQUE("name"),
	CONSTRAINT "account_type_check" CHECK ("account"."type" in ('BANK_CURRENT','BANK_OTHER','CASH')),
	CONSTRAINT "account_rera_check" CHECK ("account"."rera_role" in ('NONE','COLLECTION','DESIGNATED','TRANSACTION') and ("account"."rera_role" = 'NONE' or "account"."site_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "app_setting" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_setting_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity" text NOT NULL,
	"entity_id" integer NOT NULL,
	"action" text NOT NULL,
	"field" text,
	"old_value" text,
	"new_value" text,
	"reason" text,
	"user_id" integer,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ca_batch" (
	"id" serial PRIMARY KEY NOT NULL,
	"batch_no" text NOT NULL,
	"period_from" text NOT NULL,
	"period_to" text NOT NULL,
	"site_id" integer,
	"account_id" integer,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"file_sha256" text NOT NULL,
	"file_base64" text,
	"storage_path" text,
	"row_count" integer NOT NULL,
	"correction_count" integer DEFAULT 0 NOT NULL,
	"gross_paise" bigint DEFAULT 0 NOT NULL,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" integer,
	"void_reason" text,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ca_batch_batch_no_unique" UNIQUE("batch_no")
);
--> statement-breakpoint
CREATE TABLE "cost_head" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"group_name" text DEFAULT 'OTHER' NOT NULL,
	"rera_eligible" boolean DEFAULT true NOT NULL,
	"tally_ledger" text DEFAULT '' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cost_head_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "import_run" (
	"id" serial PRIMARY KEY NOT NULL,
	"filename" text NOT NULL,
	"file_sha256" text NOT NULL,
	"status" text DEFAULT 'PREVIEW' NOT NULL,
	"rows_total" integer DEFAULT 0 NOT NULL,
	"rows_ok" integer DEFAULT 0 NOT NULL,
	"rows_warning" integer DEFAULT 0 NOT NULL,
	"rows_error" integer DEFAULT 0 NOT NULL,
	"rows_skipped" integer DEFAULT 0 NOT NULL,
	"preview" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"undo_reason" text,
	"approved_at" timestamp with time zone,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_status_check" CHECK ("import_run"."status" in ('PREVIEW','APPROVED','DISCARDED','UNDONE'))
);
--> statement-breakpoint
CREATE TABLE "obligation" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text DEFAULT 'BILL' NOT NULL,
	"site_id" integer NOT NULL,
	"party_id" integer NOT NULL,
	"cost_head_id" integer NOT NULL,
	"amount_paise" bigint NOT NULL,
	"obl_date" text NOT NULL,
	"reference" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"void_reason" text,
	"import_id" integer,
	"import_sheet" text,
	"import_row" integer,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "obligation_amount_check" CHECK ("obligation"."amount_paise" > 0),
	CONSTRAINT "obligation_kind_check" CHECK ("obligation"."kind" in ('BILL','AGREEMENT'))
);
--> statement-breakpoint
CREATE TABLE "party" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"name_norm" text NOT NULL,
	"kind" text DEFAULT 'SUPPLIER' NOT NULL,
	"aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tally_ledger" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "party_name_norm_unique" UNIQUE("name_norm")
);
--> statement-breakpoint
CREATE TABLE "site" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"type" text DEFAULT 'DEVELOPMENT' NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"rera_flag" boolean DEFAULT false NOT NULL,
	"aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_code_unique" UNIQUE("code"),
	CONSTRAINT "site_type_check" CHECK ("site"."type" in ('DEVELOPMENT','CONTRACTING','COMPANY')),
	CONSTRAINT "site_status_check" CHECK ("site"."status" in ('ACTIVE','COMPLETED','ARCHIVED'))
);
--> statement-breakpoint
CREATE TABLE "txn" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"txn_date" text NOT NULL,
	"site_id" integer,
	"account_id" integer NOT NULL,
	"to_account_id" integer,
	"party_id" integer,
	"payee_raw" text DEFAULT '' NOT NULL,
	"cost_head_id" integer,
	"cost_nature" text,
	"receipt_type" text,
	"gross_paise" bigint NOT NULL,
	"tds_paise" bigint DEFAULT 0 NOT NULL,
	"net_paise" bigint NOT NULL,
	"tds_section" text DEFAULT '' NOT NULL,
	"payment_mode" text DEFAULT 'ONLINE' NOT NULL,
	"instrument_ref" text DEFAULT '' NOT NULL,
	"voucher_no" text DEFAULT '' NOT NULL,
	"description" text NOT NULL,
	"remarks" text DEFAULT '' NOT NULL,
	"obligation_id" integer,
	"flat_ref" text DEFAULT '' NOT NULL,
	"is_rera_withdrawal" boolean DEFAULT false NOT NULL,
	"books_status" text DEFAULT 'CLASSIFIED' NOT NULL,
	"batch_id" integer,
	"reversal_batch_id" integer,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"void_reason" text,
	"voided_at" timestamp with time zone,
	"voided_by" integer,
	"source" text DEFAULT 'MANUAL' NOT NULL,
	"import_id" integer,
	"import_sheet" text,
	"import_row" integer,
	"created_by" integer NOT NULL,
	"updated_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "txn_money_check" CHECK ("txn"."gross_paise" > 0 and "txn"."tds_paise" >= 0 and "txn"."tds_paise" <= "txn"."gross_paise" and "txn"."net_paise" = "txn"."gross_paise" - "txn"."tds_paise"),
	CONSTRAINT "txn_kind_check" CHECK ("txn"."kind" in ('PAYMENT','RECEIPT','TRANSFER')),
	CONSTRAINT "txn_transfer_check" CHECK ("txn"."kind" <> 'TRANSFER' or ("txn"."to_account_id" is not null and "txn"."to_account_id" <> "txn"."account_id" and "txn"."tds_paise" = 0 and "txn"."site_id" is null))
);
--> statement-breakpoint
CREATE TABLE "app_user" (
	"id" serial PRIMARY KEY NOT NULL,
	"auth_id" text,
	"username" text NOT NULL,
	"display_name" text NOT NULL,
	"role" text NOT NULL,
	"password_hash" text,
	"active" boolean DEFAULT true NOT NULL,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_user_auth_id_unique" UNIQUE("auth_id"),
	CONSTRAINT "app_user_username_unique" UNIQUE("username"),
	CONSTRAINT "user_role_check" CHECK ("app_user"."role" in ('accountant','md'))
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ca_batch" ADD CONSTRAINT "ca_batch_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ca_batch" ADD CONSTRAINT "ca_batch_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ca_batch" ADD CONSTRAINT "ca_batch_confirmed_by_app_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ca_batch" ADD CONSTRAINT "ca_batch_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_run" ADD CONSTRAINT "import_run_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "obligation" ADD CONSTRAINT "obligation_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "obligation" ADD CONSTRAINT "obligation_party_id_party_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."party"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "obligation" ADD CONSTRAINT "obligation_cost_head_id_cost_head_id_fk" FOREIGN KEY ("cost_head_id") REFERENCES "public"."cost_head"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "obligation" ADD CONSTRAINT "obligation_import_id_import_run_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."import_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "obligation" ADD CONSTRAINT "obligation_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "txn" ADD CONSTRAINT "txn_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "txn" ADD CONSTRAINT "txn_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "txn" ADD CONSTRAINT "txn_to_account_id_account_id_fk" FOREIGN KEY ("to_account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "txn" ADD CONSTRAINT "txn_party_id_party_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."party"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "txn" ADD CONSTRAINT "txn_cost_head_id_cost_head_id_fk" FOREIGN KEY ("cost_head_id") REFERENCES "public"."cost_head"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "txn" ADD CONSTRAINT "txn_obligation_id_obligation_id_fk" FOREIGN KEY ("obligation_id") REFERENCES "public"."obligation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "txn" ADD CONSTRAINT "txn_batch_id_ca_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."ca_batch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "txn" ADD CONSTRAINT "txn_reversal_batch_id_ca_batch_id_fk" FOREIGN KEY ("reversal_batch_id") REFERENCES "public"."ca_batch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "txn" ADD CONSTRAINT "txn_voided_by_app_user_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "txn" ADD CONSTRAINT "txn_import_id_import_run_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."import_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "txn" ADD CONSTRAINT "txn_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "txn" ADD CONSTRAINT "txn_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_site_idx" ON "account" USING btree ("site_id");--> statement-breakpoint
CREATE UNIQUE INDEX "one_designated_per_site" ON "account" USING btree ("site_id") WHERE "account"."rera_role" = 'DESIGNATED' and "account"."active" = true;--> statement-breakpoint
CREATE INDEX "audit_entity_idx" ON "audit_log" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE INDEX "audit_user_idx" ON "audit_log" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "batch_site_idx" ON "ca_batch" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "batch_account_idx" ON "ca_batch" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "import_creator_idx" ON "import_run" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "obligation_site_party_idx" ON "obligation" USING btree ("site_id","party_id");--> statement-breakpoint
CREATE INDEX "obligation_cost_idx" ON "obligation" USING btree ("cost_head_id");--> statement-breakpoint
CREATE INDEX "obligation_import_idx" ON "obligation" USING btree ("import_id");--> statement-breakpoint
CREATE UNIQUE INDEX "obligation_reference_active" ON "obligation" USING btree ("site_id","party_id","reference") WHERE "obligation"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "txn_site_date_idx" ON "txn" USING btree ("site_id","txn_date");--> statement-breakpoint
CREATE INDEX "txn_party_idx" ON "txn" USING btree ("party_id");--> statement-breakpoint
CREATE INDEX "txn_account_date_idx" ON "txn" USING btree ("account_id","txn_date");--> statement-breakpoint
CREATE INDEX "txn_to_account_idx" ON "txn" USING btree ("to_account_id");--> statement-breakpoint
CREATE INDEX "txn_obligation_idx" ON "txn" USING btree ("obligation_id");--> statement-breakpoint
CREATE INDEX "txn_batch_idx" ON "txn" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "txn_status_idx" ON "txn" USING btree ("books_status");--> statement-breakpoint
CREATE INDEX "txn_import_idx" ON "txn" USING btree ("import_id");--> statement-breakpoint
CREATE INDEX "txn_voucher_idx" ON "txn" USING btree ("voucher_no");