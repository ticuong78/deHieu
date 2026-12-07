CREATE TABLE "cash_flows" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"kind" text NOT NULL,
	"amount" double precision NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"note" text NOT NULL,
	"by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "equity_snapshots" (
	"account_id" text NOT NULL,
	"day" text NOT NULL,
	"venue" text NOT NULL,
	"label" text NOT NULL,
	"time_zone" text NOT NULL,
	"taken_at" timestamp with time zone NOT NULL,
	"cash" double precision NOT NULL,
	"positions" double precision NOT NULL,
	"open_stake" double precision NOT NULL,
	"total" double precision NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "equity_snapshots_account_id_day_pk" PRIMARY KEY("account_id","day")
);
--> statement-breakpoint
CREATE INDEX "cash_flows_account_at_idx" ON "cash_flows" USING btree ("account_id","at");--> statement-breakpoint
CREATE INDEX "equity_snapshots_taken_idx" ON "equity_snapshots" USING btree ("taken_at");