CREATE TABLE "notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"key" text NOT NULL,
	"title" text NOT NULL,
	"text" text NOT NULL,
	"path" text NOT NULL,
	"waiting" jsonb DEFAULT '["email","telegram"]'::jsonb NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"next_try_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notices_user_id_key_key" UNIQUE("user_id","key")
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"user_id" text PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"mix" jsonb NOT NULL,
	"remind" boolean NOT NULL,
	"started_reviews" boolean NOT NULL,
	"next_fill_at" timestamp with time zone NOT NULL,
	"problem" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "post_targets" ADD COLUMN "alerted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notices" ADD CONSTRAINT "notices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notices_next_try_at_idx" ON "notices" USING btree ("next_try_at") WHERE "notices"."waiting" <> '[]'::jsonb;--> statement-breakpoint
CREATE INDEX "plans_next_fill_at_idx" ON "plans" USING btree ("next_fill_at");--> statement-breakpoint
CREATE INDEX "plans_ends_at_idx" ON "plans" USING btree ("ends_at");--> statement-breakpoint
CREATE INDEX "post_targets_to_alert_idx" ON "post_targets" USING btree ("user_id") WHERE "post_targets"."status" = 'failed' and "post_targets"."alerted_at" is null;