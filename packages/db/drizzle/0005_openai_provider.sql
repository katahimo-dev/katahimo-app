ALTER TABLE "tenant_secrets" DROP CONSTRAINT "tenant_secrets_name_check";--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "ai_provider" text DEFAULT 'gemini' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "openai_report_model" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "openai_ocr_model" text;--> statement-breakpoint
ALTER TABLE "tenant_secrets" ADD CONSTRAINT "tenant_secrets_name_check" CHECK ("tenant_secrets"."name" in ('gemini_api_key', 'gchat_report_webhook', 'gchat_receipt_webhook', 'openai_api_key'));--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD CONSTRAINT "tenant_settings_ai_provider_check" CHECK ("tenant_settings"."ai_provider" in ('gemini', 'openai'));