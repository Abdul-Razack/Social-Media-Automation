CREATE TYPE "public"."ai_task" AS ENUM('write');
--> statement-breakpoint
CREATE TABLE "ai_routes" (
	"user_id" text NOT NULL,
	"task" "ai_task" NOT NULL,
	"connection_id" uuid NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "ai_routes_user_id_task_connection_id_pk" PRIMARY KEY("user_id","task","connection_id")
);
--> statement-breakpoint
ALTER TABLE "connections" ADD COLUMN "last_error" text;
--> statement-breakpoint
ALTER TABLE "ai_routes" ADD CONSTRAINT "ai_routes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_id_user_id_key" UNIQUE("id","user_id");
--> statement-breakpoint
ALTER TABLE "ai_routes" ADD CONSTRAINT "ai_routes_connection_id_user_id_connections_id_user_id_fk" FOREIGN KEY ("connection_id","user_id") REFERENCES "public"."connections"("id","user_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- Keys saved before this change join the order by age.
INSERT INTO "ai_routes" ("user_id", "task", "connection_id", "position")
SELECT "user_id", 'write', "id", row_number() OVER (PARTITION BY "user_id" ORDER BY "created_at") - 1
FROM "connections" WHERE "type" = 'ai';
