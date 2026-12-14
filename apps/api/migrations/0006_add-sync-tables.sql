CREATE TABLE "change" (
	"workspace_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"entity" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"op" text NOT NULL,
	"project_id" uuid,
	"ref_project_id" uuid,
	"team_id" uuid,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "change_pkey" PRIMARY KEY("workspace_id","seq"),
	CONSTRAINT "change_seq_check" CHECK ("change"."seq" > 0),
	CONSTRAINT "change_entity_check" CHECK ("change"."entity" in ('workspace', 'user', 'workspace_member', 'label', 'team', 'team_member', 'project', 'project_member', 'issue', 'issue_alias', 'issue_label', 'comment', 'activity_event', 'activity_event_ref', 'assignment_marker', 'saved_view')),
	CONSTRAINT "change_op_check" CHECK ("change"."op" in ('upsert', 'delete'))
);
--> statement-breakpoint
CREATE TABLE "client_mutation_result" (
	"client_id" uuid NOT NULL,
	"mutation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"outcome" text NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_mutation_result_pkey" PRIMARY KEY("client_id","mutation_id"),
	CONSTRAINT "client_mutation_result_outcome_check" CHECK ("client_mutation_result"."outcome" in ('applied', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "workspace_counter" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"last_seq" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "change" ADD CONSTRAINT "change_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_mutation_result" ADD CONSTRAINT "client_mutation_result_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_counter" ADD CONSTRAINT "workspace_counter_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;