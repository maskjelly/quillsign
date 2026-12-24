CREATE TABLE `sign_relay_pairs` (
	`id` text PRIMARY KEY NOT NULL,
	`write_token_hash` blob NOT NULL,
	`read_token_hash` blob NOT NULL,
	`ciphertext` blob,
	`bytes` integer DEFAULT 0 NOT NULL,
	`ip_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `sign_relay_pairs_expires_idx` ON `sign_relay_pairs` (`expires_at`);--> statement-breakpoint
CREATE INDEX `sign_relay_pairs_ip_idx` ON `sign_relay_pairs` (`ip_hash`);--> statement-breakpoint
CREATE TABLE `rate_limits` (
	`key` text NOT NULL,
	`window_start` integer NOT NULL,
	`count` integer NOT NULL,
	`expires_at` integer NOT NULL,
	PRIMARY KEY(`key`, `window_start`)
);
--> statement-breakpoint
CREATE INDEX `rate_limits_expires_idx` ON `rate_limits` (`expires_at`);