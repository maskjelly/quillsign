CREATE TABLE `seal_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`cert_pem` text NOT NULL,
	`private_key_sealed` text NOT NULL,
	`cert_sha256` text NOT NULL,
	`created_at` integer NOT NULL
);
