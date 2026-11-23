BEGIN;

ALTER TABLE tasks
  ADD COLUMN checklist_required boolean NOT NULL DEFAULT false;

CREATE TABLE task_checklist_items (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  task_id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  is_required boolean NOT NULL DEFAULT true,
  is_completed boolean NOT NULL DEFAULT false,
  completed_at timestamptz,
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, id),
  FOREIGN KEY (agency_id, task_id) REFERENCES tasks(agency_id, id),
  CHECK ((is_completed AND completed_at IS NOT NULL) OR (NOT is_completed AND completed_at IS NULL))
);

CREATE INDEX task_checklist_items_task_order_idx
  ON task_checklist_items(agency_id, task_id, status, sort_order, created_at, id);

ALTER TABLE task_checklist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_checklist_items FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON task_checklist_items
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());
GRANT SELECT, INSERT, UPDATE ON task_checklist_items TO ocs_app;

COMMIT;
