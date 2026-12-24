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
DROP INDEX `sso_identities_connection_subject_uq`;--> statement-breakpoint
ALTER TABLE `sso_identities` ADD `issuer` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `sso_identities_connection_issuer_subject_uq` ON `sso_identities` (`connection_id`,`issuer`,`subject`);