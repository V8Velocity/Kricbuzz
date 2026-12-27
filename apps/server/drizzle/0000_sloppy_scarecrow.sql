CREATE TABLE "chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"author_name" text NOT NULL,
	"text" text NOT NULL,
	"moderation_status" text DEFAULT 'approved' NOT NULL,
	"moderation_source" text DEFAULT 'local' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commentary_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" text NOT NULL,
	"seq" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 3 NOT NULL,
	"provider" text,
	"model" text,
	"payload" jsonb NOT NULL,
	"result_text" text,
	"last_error" text,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" text NOT NULL,
	"seq" integer NOT NULL,
	"edition" integer NOT NULL,
	"innings" integer NOT NULL,
	"over" integer NOT NULL,
	"ball_in_over" integer NOT NULL,
	"delivery_in_over" integer NOT NULL,
	"legal_ball" boolean NOT NULL,
	"striker_id" text NOT NULL,
	"non_striker_id" text NOT NULL,
	"bowler_id" text NOT NULL,
	"runs_bat" integer DEFAULT 0 NOT NULL,
	"runs_extra" integer DEFAULT 0 NOT NULL,
	"runs_total" integer DEFAULT 0 NOT NULL,
	"extra_type" text DEFAULT 'none' NOT NULL,
	"is_wicket" boolean DEFAULT false NOT NULL,
	"wicket_type" text,
	"dismissed_player_id" text,
	"is_boundary" boolean DEFAULT false NOT NULL,
	"boundary_type" text,
	"is_free_hit" boolean DEFAULT false NOT NULL,
	"outcome_code" text NOT NULL,
	"commentary_text" text NOT NULL,
	"commentary_source" text DEFAULT 'deterministic' NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_outbox" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"match_id" text NOT NULL,
	"event_type" text NOT NULL,
	"seq" integer,
	"dedupe_key" text NOT NULL,
	"payload" jsonb NOT NULL,
	"published_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "highlights" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" text NOT NULL,
	"edition" integer NOT NULL,
	"innings" integer NOT NULL,
	"language" text DEFAULT 'en' NOT NULL,
	"items" jsonb NOT NULL,
	"source" text DEFAULT 'deterministic' NOT NULL,
	"as_of_seq" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "innings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" text NOT NULL,
	"edition" integer NOT NULL,
	"innings_number" integer NOT NULL,
	"batting_team_code" text NOT NULL,
	"bowling_team_code" text NOT NULL,
	"runs" integer DEFAULT 0 NOT NULL,
	"wickets" integer DEFAULT 0 NOT NULL,
	"legal_balls" integer DEFAULT 0 NOT NULL,
	"total_deliveries" integer DEFAULT 0 NOT NULL,
	"extras_wide" integer DEFAULT 0 NOT NULL,
	"extras_no_ball" integer DEFAULT 0 NOT NULL,
	"extras_bye" integer DEFAULT 0 NOT NULL,
	"extras_leg_bye" integer DEFAULT 0 NOT NULL,
	"target_runs" integer,
	"status" text DEFAULT 'live' NOT NULL,
	"striker_id" text NOT NULL,
	"non_striker_id" text NOT NULL,
	"bowler_id" text NOT NULL,
	"free_hit" boolean DEFAULT false NOT NULL,
	"scorecard" jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "match_editions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" text NOT NULL,
	"edition" integer NOT NULL,
	"status" text DEFAULT 'live' NOT NULL,
	"toss_winner" text NOT NULL,
	"toss_decision" text NOT NULL,
	"start_seq" integer DEFAULT 0 NOT NULL,
	"end_seq" integer,
	"result_summary" text,
	"winner_team_code" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "matches" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"format" text DEFAULT 'T20' NOT NULL,
	"status" text DEFAULT 'live' NOT NULL,
	"is_simulation" boolean DEFAULT true NOT NULL,
	"simulation_label" text NOT NULL,
	"venue" jsonb NOT NULL,
	"teams" jsonb NOT NULL,
	"overs_limit" integer DEFAULT 20 NOT NULL,
	"current_edition" integer DEFAULT 1 NOT NULL,
	"current_innings" integer DEFAULT 1 NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL,
	"snapshot" jsonb NOT NULL,
	"next_due_at" timestamp with time zone,
	"simulator_seed" integer DEFAULT 202601 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "predictions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"match_id" text NOT NULL,
	"edition" integer NOT NULL,
	"innings" integer NOT NULL,
	"over" integer NOT NULL,
	"bucket" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"actual_runs" integer,
	"actual_bucket" text,
	"points_awarded" integer,
	"settled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" text DEFAULT 'fan' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commentary_jobs" ADD CONSTRAINT "commentary_jobs_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_outbox" ADD CONSTRAINT "event_outbox_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "highlights" ADD CONSTRAINT "highlights_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "innings" ADD CONSTRAINT "innings_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_editions" ADD CONSTRAINT "match_editions_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_messages_recent_idx" ON "chat_messages" USING btree ("match_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "commentary_jobs_match_seq_uidx" ON "commentary_jobs" USING btree ("match_id","seq");--> statement-breakpoint
CREATE INDEX "commentary_jobs_poll_idx" ON "commentary_jobs" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE UNIQUE INDEX "deliveries_match_seq_uidx" ON "deliveries" USING btree ("match_id","seq");--> statement-breakpoint
CREATE INDEX "deliveries_match_edition_innings_over_seq_idx" ON "deliveries" USING btree ("match_id","edition","innings","over","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "event_outbox_dedupe_key_uidx" ON "event_outbox" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "event_outbox_unpublished_idx" ON "event_outbox" USING btree ("published_at","id");--> statement-breakpoint
CREATE INDEX "event_outbox_match_id_idx" ON "event_outbox" USING btree ("match_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "highlights_match_edition_innings_lang_uidx" ON "highlights" USING btree ("match_id","edition","innings","language");--> statement-breakpoint
CREATE UNIQUE INDEX "innings_match_edition_number_uidx" ON "innings" USING btree ("match_id","edition","innings_number");--> statement-breakpoint
CREATE UNIQUE INDEX "match_editions_match_edition_uidx" ON "match_editions" USING btree ("match_id","edition");--> statement-breakpoint
CREATE UNIQUE INDEX "matches_slug_uidx" ON "matches" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "matches_next_due_at_idx" ON "matches" USING btree ("next_due_at");--> statement-breakpoint
CREATE UNIQUE INDEX "predictions_user_match_edition_innings_over_uidx" ON "predictions" USING btree ("user_id","match_id","edition","innings","over");--> statement-breakpoint
CREATE INDEX "predictions_settlement_idx" ON "predictions" USING btree ("match_id","edition","innings","over","status");--> statement-breakpoint
CREATE INDEX "predictions_leaderboard_idx" ON "predictions" USING btree ("match_id","edition","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_token_hash_uidx" ON "sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expires_at_idx" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_lower_uidx" ON "users" USING btree (lower("email"));