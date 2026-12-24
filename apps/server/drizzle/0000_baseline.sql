CREATE TABLE `api_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`created_by` text NOT NULL,
	`name` text NOT NULL,
	`prefix` text NOT NULL,
	`key_hash` text NOT NULL,
	`last_used_at` integer,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_keys_key_hash_unique` ON `api_keys` (`key_hash`);--> statement-breakpoint
CREATE INDEX `api_keys_workspace_idx` ON `api_keys` (`workspace_id`);--> statement-breakpoint
CREATE TABLE `api_request_counts` (
	`workspace_id` text NOT NULL,
	`day` text NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`workspace_id`, `day`),
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `audit_events` (
	`id` text PRIMARY KEY NOT NULL,
	`envelope_id` text NOT NULL,
	`seq` integer NOT NULL,
	`type` text NOT NULL,
	`actor_type` text NOT NULL,
	`actor_id` text,
	`actor_label` text NOT NULL,
	`ip` text,
	`user_agent` text,
	`data` text NOT NULL,
	`created_at` integer NOT NULL,
	`prev_hash` text NOT NULL,
	`hash` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `audit_events_envelope_seq_uq` ON `audit_events` (`envelope_id`,`seq`);--> statement-breakpoint
CREATE INDEX `audit_events_hash_idx` ON `audit_events` (`hash`);--> statement-breakpoint
CREATE INDEX `audit_events_created_idx` ON `audit_events` (`created_at`);--> statement-breakpoint
CREATE TABLE `audit_heads` (
	`envelope_id` text PRIMARY KEY NOT NULL,
	`seq` integer NOT NULL,
	`hash` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `email_verification_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `password_reset_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`active_workspace_id` text NOT NULL,
	`csrf_token` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`ip` text,
	`user_agent` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`active_workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`password_hash` text NOT NULL,
	`email_verified_at` integer,
	`is_instance_admin` integer DEFAULT false NOT NULL,
	`deleted_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);--> statement-breakpoint
CREATE TABLE `completion_deliveries` (
	`envelope_id` text NOT NULL,
	`party` text NOT NULL,
	`recipient_id` text,
	`user_id` text,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`status` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`lease_id` text,
	`lease_until` integer,
	`last_error` text,
	`sent_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`envelope_id`, `party`),
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`recipient_id`) REFERENCES `recipients`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `completion_deliveries_due_idx` ON `completion_deliveries` (`status`,`next_attempt_at`);--> statement-breakpoint
CREATE TABLE `envelope_completions` (
	`envelope_id` text PRIMARY KEY NOT NULL,
	`lease_id` text,
	`lease_until` integer,
	`failure` text,
	`failed_document_id` text,
	`last_error` text,
	`published_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `entitlement_overrides` (
	`workspace_id` text NOT NULL,
	`key` text NOT NULL,
	`value` text,
	`note` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`workspace_id`, `key`),
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`plan` text NOT NULL,
	`status` text NOT NULL,
	`seats` integer,
	`current_period_end` integer,
	`provider` text NOT NULL,
	`provider_ref` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_workspace_id_unique` ON `subscriptions` (`workspace_id`);--> statement-breakpoint
CREATE TABLE `documents` (
	`id` text PRIMARY KEY NOT NULL,
	`envelope_id` text NOT NULL,
	`position` integer NOT NULL,
	`filename` text NOT NULL,
	`file_id` text NOT NULL,
	`sha256` text NOT NULL,
	`page_count` integer NOT NULL,
	`pages` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `documents_envelope_idx` ON `documents` (`envelope_id`,`position`);--> statement-breakpoint
CREATE INDEX `documents_sha_idx` ON `documents` (`sha256`);--> statement-breakpoint
CREATE TABLE `envelopes` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`created_by` text NOT NULL,
	`title` text NOT NULL,
	`subject` text,
	`message` text,
	`status` text NOT NULL,
	`expiry_days` integer DEFAULT 30 NOT NULL,
	`sent_at` integer,
	`completed_at` integer,
	`voided_at` integer,
	`declined_at` integer,
	`expired_at` integer,
	`expires_at` integer,
	`void_reason` text,
	`completed_file_id` text,
	`certificate_file_id` text,
	`completed_sha256` text,
	`certificate_sha256` text,
	`completion_attempts` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`completed_file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`certificate_file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `envelopes_workspace_status_updated_idx` ON `envelopes` (`workspace_id`,`status`,`updated_at`);--> statement-breakpoint
CREATE INDEX `envelopes_created_by_idx` ON `envelopes` (`created_by`);--> statement-breakpoint
CREATE INDEX `envelopes_workspace_sent_idx` ON `envelopes` (`workspace_id`,`sent_at`);--> statement-breakpoint
CREATE INDEX `envelopes_completed_sha_idx` ON `envelopes` (`completed_sha256`);--> statement-breakpoint
CREATE INDEX `envelopes_certificate_sha_idx` ON `envelopes` (`certificate_sha256`);--> statement-breakpoint
CREATE INDEX `envelopes_status_expires_idx` ON `envelopes` (`status`,`expires_at`);--> statement-breakpoint
CREATE TABLE `fields` (
	`id` text PRIMARY KEY NOT NULL,
	`envelope_id` text NOT NULL,
	`document_id` text NOT NULL,
	`recipient_id` text NOT NULL,
	`kind` text NOT NULL,
	`page` integer NOT NULL,
	`x` real NOT NULL,
	`y` real NOT NULL,
	`w` real NOT NULL,
	`h` real NOT NULL,
	`required` integer DEFAULT true NOT NULL,
	`label` text,
	`font_size` real,
	`value` text,
	`signature_id` text,
	`filled_at` integer,
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`recipient_id`) REFERENCES `recipients`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`signature_id`) REFERENCES `signatures`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `fields_envelope_idx` ON `fields` (`envelope_id`);--> statement-breakpoint
CREATE INDEX `fields_recipient_idx` ON `fields` (`recipient_id`);--> statement-breakpoint
CREATE TABLE `recipients` (
	`id` text PRIMARY KEY NOT NULL,
	`envelope_id` text NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`routing_order` integer DEFAULT 1 NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`color_index` integer NOT NULL,
	`status` text NOT NULL,
	`access_code_hash` text,
	`access_code_failures` integer DEFAULT 0 NOT NULL,
	`delivery` text DEFAULT 'email' NOT NULL,
	`invited_at` integer,
	`viewed_at` integer,
	`signed_at` integer,
	`declined_at` integer,
	`decline_reason` text,
	`last_reminded_at` integer,
	`sign_ip` text,
	`sign_user_agent` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `recipients_envelope_order_idx` ON `recipients` (`envelope_id`,`routing_order`);--> statement-breakpoint
CREATE TABLE `files` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`storage_key` text NOT NULL,
	`content_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`created_at` integer NOT NULL,
	`purged_at` integer,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `files_storage_key_unique` ON `files` (`storage_key`);--> statement-breakpoint
CREATE TABLE `envelope_reminder_settings` (
	`envelope_id` text PRIMARY KEY NOT NULL,
	`enabled` integer NOT NULL,
	`first_after_days` integer NOT NULL,
	`repeat_every_days` integer,
	`max_reminders` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `reminder_sends` (
	`id` text PRIMARY KEY NOT NULL,
	`envelope_id` text NOT NULL,
	`recipient_id` text NOT NULL,
	`email` text NOT NULL,
	`sent_at` integer NOT NULL,
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`recipient_id`) REFERENCES `recipients`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `reminder_sends_recipient_idx` ON `reminder_sends` (`recipient_id`);--> statement-breakpoint
CREATE INDEX `reminder_sends_email_sent_idx` ON `reminder_sends` (`email`,`sent_at`);--> statement-breakpoint
CREATE TABLE `retention_purges` (
	`envelope_id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`purged_at` integer NOT NULL,
	`source` text NOT NULL,
	`retention_days` integer NOT NULL,
	`files` text NOT NULL,
	`pending_keys` text NOT NULL,
	`blobs_deleted_at` integer,
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `retention_purges_workspace_idx` ON `retention_purges` (`workspace_id`,`purged_at`);--> statement-breakpoint
CREATE INDEX `retention_purges_pending_idx` ON `retention_purges` (`blobs_deleted_at`);--> statement-breakpoint
CREATE TABLE `retention_warnings` (
	`envelope_id` text PRIMARY KEY NOT NULL,
	`warned_at` integer NOT NULL,
	`purge_after` integer NOT NULL,
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `consents` (
	`id` text PRIMARY KEY NOT NULL,
	`recipient_id` text NOT NULL,
	`envelope_id` text NOT NULL,
	`disclosure_version` text NOT NULL,
	`disclosure_sha256` text NOT NULL,
	`ip` text,
	`user_agent` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`recipient_id`) REFERENCES `recipients`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `consents_recipient_uq` ON `consents` (`recipient_id`);--> statement-breakpoint
CREATE TABLE `signatures` (
	`id` text PRIMARY KEY NOT NULL,
	`envelope_id` text NOT NULL,
	`recipient_id` text NOT NULL,
	`kind` text NOT NULL,
	`method` text NOT NULL,
	`file_id` text NOT NULL,
	`sha256` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`recipient_id`) REFERENCES `recipients`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `signer_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`recipient_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`recipient_id`) REFERENCES `recipients`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `signing_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`recipient_id` text NOT NULL,
	`envelope_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`purpose` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	`last_used_at` integer,
	FOREIGN KEY (`recipient_id`) REFERENCES `recipients`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `signing_tokens_token_hash_unique` ON `signing_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `signing_tokens_recipient_idx` ON `signing_tokens` (`recipient_id`);--> statement-breakpoint
CREATE TABLE `template_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`template_id` text NOT NULL,
	`position` integer NOT NULL,
	`filename` text NOT NULL,
	`file_id` text NOT NULL,
	`sha256` text NOT NULL,
	`page_count` integer NOT NULL,
	`pages` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `template_documents_template_idx` ON `template_documents` (`template_id`,`position`);--> statement-breakpoint
CREATE TABLE `template_fields` (
	`id` text PRIMARY KEY NOT NULL,
	`template_id` text NOT NULL,
	`document_id` text NOT NULL,
	`role_id` text NOT NULL,
	`kind` text NOT NULL,
	`page` integer NOT NULL,
	`x` real NOT NULL,
	`y` real NOT NULL,
	`w` real NOT NULL,
	`h` real NOT NULL,
	`required` integer DEFAULT true NOT NULL,
	`label` text,
	`font_size` real,
	FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `template_documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`role_id`) REFERENCES `template_roles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `template_fields_template_idx` ON `template_fields` (`template_id`);--> statement-breakpoint
CREATE INDEX `template_fields_role_idx` ON `template_fields` (`role_id`);--> statement-breakpoint
CREATE TABLE `template_roles` (
	`id` text PRIMARY KEY NOT NULL,
	`template_id` text NOT NULL,
	`name` text NOT NULL,
	`role` text NOT NULL,
	`routing_order` integer DEFAULT 1 NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`color_index` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `template_roles_template_idx` ON `template_roles` (`template_id`,`position`);--> statement-breakpoint
CREATE TABLE `templates` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`created_by` text NOT NULL,
	`title` text NOT NULL,
	`subject` text,
	`message` text,
	`expiry_days` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `templates_workspace_owner_updated_idx` ON `templates` (`workspace_id`,`created_by`,`updated_at`);--> statement-breakpoint
CREATE TABLE `webhook_cursors` (
	`name` text PRIMARY KEY NOT NULL,
	`position` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `webhook_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`endpoint_id` text NOT NULL,
	`event_id` text NOT NULL,
	`event_type` text NOT NULL,
	`status` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer,
	`locked_until` integer,
	`last_attempt_at` integer,
	`response_status` integer,
	`response_body` text,
	`error` text,
	`duration_ms` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`endpoint_id`) REFERENCES `webhook_endpoints`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `webhook_events`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `webhook_deliveries_endpoint_event_uq` ON `webhook_deliveries` (`endpoint_id`,`event_id`);--> statement-breakpoint
CREATE INDEX `webhook_deliveries_due_idx` ON `webhook_deliveries` (`status`,`next_attempt_at`);--> statement-breakpoint
CREATE INDEX `webhook_deliveries_endpoint_created_idx` ON `webhook_deliveries` (`endpoint_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `webhook_endpoints` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`created_by` text,
	`url` text NOT NULL,
	`description` text,
	`events` text NOT NULL,
	`enabled` integer NOT NULL,
	`secret` text NOT NULL,
	`secret_prefix` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `webhook_endpoints_workspace_idx` ON `webhook_endpoints` (`workspace_id`);--> statement-breakpoint
CREATE TABLE `webhook_events` (
	`id` text PRIMARY KEY NOT NULL,
	`audit_event_id` text,
	`workspace_id` text NOT NULL,
	`envelope_id` text,
	`type` text NOT NULL,
	`body` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`audit_seq` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `webhook_events_audit_uq` ON `webhook_events` (`audit_event_id`);--> statement-breakpoint
CREATE INDEX `webhook_events_created_idx` ON `webhook_events` (`created_at`);--> statement-breakpoint
CREATE TABLE `memberships` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `memberships_workspace_user_uq` ON `memberships` (`workspace_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `workspaces` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `billing_events` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`type` text NOT NULL,
	`workspace_id` text,
	`subscription_ref` text NOT NULL,
	`provider_status` text NOT NULL,
	`terminal` integer NOT NULL,
	`event_created_at` integer NOT NULL,
	`outcome` text NOT NULL,
	`processed_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `billing_events_subscription_ref_idx` ON `billing_events` (`provider`,`subscription_ref`);--> statement-breakpoint
CREATE TABLE `billing_subscriptions` (
	`workspace_id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`provider_ref` text NOT NULL,
	`provider_status` text NOT NULL,
	`last_event_at` integer NOT NULL,
	`last_event_id` text NOT NULL,
	`grace_ends_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `branding` (
	`workspace_id` text PRIMARY KEY NOT NULL,
	`accent_color` text,
	`logo_storage_key` text,
	`logo_content_type` text,
	`logo_sha256` text,
	`logo_size_bytes` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `bulk_send_events` (
	`id` text PRIMARY KEY NOT NULL,
	`bulk_send_id` text NOT NULL,
	`seq` integer NOT NULL,
	`type` text NOT NULL,
	`actor_type` text NOT NULL,
	`actor_id` text,
	`actor_label` text NOT NULL,
	`ip` text,
	`user_agent` text,
	`data` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`bulk_send_id`) REFERENCES `bulk_sends`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `bulk_send_events_batch_idx` ON `bulk_send_events` (`bulk_send_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `bulk_send_rows` (
	`id` text PRIMARY KEY NOT NULL,
	`bulk_send_id` text NOT NULL,
	`row_number` integer NOT NULL,
	`status` text NOT NULL,
	`data` text NOT NULL,
	`envelope_id` text,
	`error_code` text,
	`error_message` text,
	`processed_at` integer,
	FOREIGN KEY (`bulk_send_id`) REFERENCES `bulk_sends`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bulk_send_rows_batch_row_uq` ON `bulk_send_rows` (`bulk_send_id`,`row_number`);--> statement-breakpoint
CREATE INDEX `bulk_send_rows_batch_status_idx` ON `bulk_send_rows` (`bulk_send_id`,`status`,`row_number`);--> statement-breakpoint
CREATE TABLE `bulk_sends` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`created_by` text NOT NULL,
	`title` text NOT NULL,
	`template_id` text NOT NULL,
	`template_title` text NOT NULL,
	`subject` text,
	`message` text,
	`status` text NOT NULL,
	`paused_reason` text,
	`failure_reason` text,
	`csv_filename` text,
	`csv_sha256` text NOT NULL,
	`total` integer NOT NULL,
	`lease_until` integer,
	`lease_owner` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `bulk_sends_workspace_created_idx` ON `bulk_sends` (`workspace_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `bulk_sends_status_idx` ON `bulk_sends` (`status`,`lease_until`);--> statement-breakpoint
CREATE TABLE `embedded_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`token_id` text NOT NULL,
	`workspace_id` text NOT NULL,
	`envelope_id` text NOT NULL,
	`recipient_id` text NOT NULL,
	`api_key_id` text NOT NULL,
	`frame_origin` text,
	`open_by` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`token_id`) REFERENCES `signing_tokens`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`recipient_id`) REFERENCES `recipients`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `embedded_sessions_token_id_unique` ON `embedded_sessions` (`token_id`);--> statement-breakpoint
CREATE INDEX `embedded_sessions_envelope_idx` ON `embedded_sessions` (`envelope_id`,`recipient_id`);--> statement-breakpoint
CREATE TABLE `embedded_settings` (
	`workspace_id` text PRIMARY KEY NOT NULL,
	`allowed_origins` text NOT NULL,
	`updated_by` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `org_audit_anchors` (
	`workspace_id` text PRIMARY KEY NOT NULL,
	`through_seq` integer NOT NULL,
	`hash` text NOT NULL,
	`trimmed_before` integer NOT NULL,
	`purged_total` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `org_audit_events` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`seq` integer NOT NULL,
	`type` text NOT NULL,
	`outcome` text NOT NULL,
	`actor_type` text NOT NULL,
	`actor_user_id` text,
	`actor_api_key_id` text,
	`actor_label` text NOT NULL,
	`target_type` text,
	`target_id` text,
	`target_label` text,
	`data` text NOT NULL,
	`ip` text,
	`user_agent` text,
	`occurred_at` integer NOT NULL,
	`prev_hash` text NOT NULL,
	`hash` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `org_audit_events_ws_seq_uq` ON `org_audit_events` (`workspace_id`,`seq`);--> statement-breakpoint
CREATE INDEX `org_audit_events_ws_time_idx` ON `org_audit_events` (`workspace_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `org_audit_events_ws_type_idx` ON `org_audit_events` (`workspace_id`,`type`);--> statement-breakpoint
CREATE INDEX `org_audit_events_ws_actor_idx` ON `org_audit_events` (`workspace_id`,`actor_user_id`);--> statement-breakpoint
CREATE TABLE `org_audit_heads` (
	`workspace_id` text PRIMARY KEY NOT NULL,
	`seq` integer NOT NULL,
	`hash` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `org_audit_retention` (
	`workspace_id` text PRIMARY KEY NOT NULL,
	`mode` text NOT NULL,
	`days` integer,
	`updated_at` integer NOT NULL,
	`updated_by_id` text,
	`updated_by_label` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `org_audit_sinks` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`enabled` integer NOT NULL,
	`url` text,
	`format` text,
	`secret` text,
	`auth_header_name` text,
	`auth_header_value` text,
	`host` text,
	`port` integer,
	`ca_cert` text,
	`cursor_seq` integer NOT NULL,
	`consecutive_failures` integer NOT NULL,
	`next_attempt_at` integer,
	`lease_until` integer,
	`last_delivered_at` integer,
	`last_error` text,
	`last_error_at` integer,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `org_audit_sinks_ws_idx` ON `org_audit_sinks` (`workspace_id`);--> statement-breakpoint
CREATE TABLE `legal_holds` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`envelope_id` text NOT NULL,
	`reason` text NOT NULL,
	`placed_at` integer NOT NULL,
	`placed_by_id` text,
	`placed_by_label` text NOT NULL,
	`released_at` integer,
	`released_by_id` text,
	`released_by_label` text,
	`release_reason` text
);
--> statement-breakpoint
CREATE INDEX `legal_holds_envelope_idx` ON `legal_holds` (`envelope_id`,`released_at`);--> statement-breakpoint
CREATE INDEX `legal_holds_ws_idx` ON `legal_holds` (`workspace_id`,`released_at`);--> statement-breakpoint
CREATE TABLE `retention_policies` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`mode` text NOT NULL,
	`days` integer,
	`created_at` integer NOT NULL,
	`created_by_id` text,
	`created_by_label` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `retention_policies_ws_idx` ON `retention_policies` (`workspace_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `sms_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`recipient_id` text NOT NULL,
	`revision` integer NOT NULL,
	`code_hash` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`delivery` text NOT NULL,
	`provider` text,
	`provider_message_id` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	FOREIGN KEY (`recipient_id`) REFERENCES `recipients`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sms_codes_recipient_created_idx` ON `sms_codes` (`recipient_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `sms_recipients` (
	`recipient_id` text PRIMARY KEY NOT NULL,
	`envelope_id` text NOT NULL,
	`workspace_id` text NOT NULL,
	`phone_e164` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`failed_attempts` integer DEFAULT 0 NOT NULL,
	`locked_at` integer,
	`last_sent_at` integer,
	`verified_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`recipient_id`) REFERENCES `recipients`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sms_recipients_envelope_idx` ON `sms_recipients` (`envelope_id`);--> statement-breakpoint
CREATE TABLE `sms_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`recipient_id` text NOT NULL,
	`revision` integer NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`recipient_id`) REFERENCES `recipients`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `sms_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`envelope_id` text NOT NULL,
	`recipient_id` text NOT NULL,
	`period` text NOT NULL,
	`segments` integer DEFAULT 1 NOT NULL,
	`overage` integer DEFAULT false NOT NULL,
	`provider` text NOT NULL,
	`provider_message_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sms_usage_workspace_period_idx` ON `sms_usage` (`workspace_id`,`period`);--> statement-breakpoint
CREATE TABLE `sso_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`protocol` text NOT NULL,
	`display_name` text NOT NULL,
	`enabled` integer NOT NULL,
	`enforce` integer NOT NULL,
	`jit_provisioning` integer NOT NULL,
	`default_role` text NOT NULL,
	`config` text NOT NULL,
	`secret_sealed` text,
	`created_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sso_connections_workspace_id_unique` ON `sso_connections` (`workspace_id`);--> statement-breakpoint
CREATE TABLE `sso_domains` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`workspace_id` text NOT NULL,
	`domain` text NOT NULL,
	`verification_token` text NOT NULL,
	`verified_at` integer,
	`verified_domain` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `sso_connections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sso_domains_verified_domain_unique` ON `sso_domains` (`verified_domain`);--> statement-breakpoint
CREATE UNIQUE INDEX `sso_domains_connection_domain_uq` ON `sso_domains` (`connection_id`,`domain`);--> statement-breakpoint
CREATE TABLE `sso_identities` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`user_id` text NOT NULL,
	`issuer` text DEFAULT '' NOT NULL,
	`subject` text NOT NULL,
	`email` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_login_at` integer NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `sso_connections`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sso_identities_connection_issuer_subject_uq` ON `sso_identities` (`connection_id`,`issuer`,`subject`);--> statement-breakpoint
CREATE INDEX `sso_identities_user_idx` ON `sso_identities` (`user_id`);--> statement-breakpoint
CREATE TABLE `sso_login_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`browser_hash` text NOT NULL,
	`attempt` text NOT NULL,
	`return_to` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `sso_connections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sso_login_attempts_expires_idx` ON `sso_login_attempts` (`expires_at`);--> statement-breakpoint
CREATE TABLE `team_audit_events` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`seq` integer NOT NULL,
	`type` text NOT NULL,
	`actor_user_id` text,
	`actor_label` text NOT NULL,
	`target_user_id` text,
	`target_email` text,
	`data` text NOT NULL,
	`ip` text,
	`user_agent` text,
	`created_at` integer NOT NULL,
	`prev_hash` text NOT NULL,
	`hash` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_audit_events_ws_seq_uq` ON `team_audit_events` (`workspace_id`,`seq`);--> statement-breakpoint
CREATE TABLE `team_invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`token_hash` text NOT NULL,
	`invited_by` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`accepted_at` integer,
	`accepted_by` text,
	`revoked_at` integer,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`invited_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`accepted_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_invitations_token_uq` ON `team_invitations` (`token_hash`);--> statement-breakpoint
CREATE INDEX `team_invitations_ws_email_idx` ON `team_invitations` (`workspace_id`,`email`);--> statement-breakpoint
CREATE TABLE `team_member_removals` (
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`removed_by` text,
	`removed_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`removed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_member_removals_ws_user_uq` ON `team_member_removals` (`workspace_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `team_settings` (
	`workspace_id` text PRIMARY KEY NOT NULL,
	`member_envelope_access` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
