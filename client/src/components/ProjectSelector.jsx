import { Link } from 'react-router-dom';
import { Button, Card, EmptyState, FilterDropdown, StatusBadge } from './ui';
import { FolderIcon } from './Icons';

export function ProjectSelector({
  projects,
  projectId,
  onChange,
  myRole,
}) {
  if (!projects || projects.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <FilterDropdown
        label="Select project"
        value={projectId}
        onChange={onChange}
        options={projects.map((p) => ({
          value: p.id,
          label: p.name,
        }))}
      />
      {myRole && <StatusBadge tone="brand">{myRole}</StatusBadge>}
    </div>
  );
}

export function NoProjectSelected({ sectionName }) {
  return (
    <Card className="p-8">
      <EmptyState
        icon={<FolderIcon className="h-5 w-5" />}
        title="No projects available"
        description={`Create a project first to manage ${sectionName.toLowerCase()}.`}
        action={
          <Link to="/projects">
            <Button size="sm">Go to Projects</Button>
          </Link>
        }
      />
    </Card>
  );
}
