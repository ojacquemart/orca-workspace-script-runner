// UI only: every state and action comes from ./panel-state.
import {
  Badge, Box, Button, Callout, Collapsible, EmptyState, Heading, IconButton, Input, read, Row, set,
  Stack, Tab, Tabs, Text, type OrcaNode, type PanelContext
} from 'orca'
import type { FrequentRow } from './core/runner-state'
import type { RunEntry, ScriptInfo, ScriptProject } from './core/types'
import {
  clearUsage, collapsed, error, focusScript, frequentRows, keyOf, pinSet, query, refresh, restartScript,
  runScript, runner, runsByKey, scan, setPinned, setupPanel, stopScript, tab, toggleProject, visibleProjects,
  type ViewTab
} from './panel-state'

export const setup = (ctx: PanelContext): void => setupPanel(ctx)

type RowProps = { project: ScriptProject; script: ScriptInfo; extra?: OrcaNode }

const RunControls = ({ project, script }: RowProps) => {
  const key = keyOf(project, script.name)
  const run = read(runsByKey).get(key)
  const pinned = read(pinSet).has(key)
  const label = `${script.name} (${project.name})`
  return (
    <Row gap="none">
      {run ? (
        <>
          <IconButton icon="terminal" label={`Focus ${label}`} tooltip="Focus terminal" size="xs" variant="ghost" onPress={() => focusScript(key)} />
          <IconButton icon="refresh" label={`Restart ${label}`} tooltip="Restart" size="xs" variant="ghost" onPress={() => restartScript(key)} />
          <IconButton icon="stop" label={`Stop ${label}`} tooltip="Stop" size="xs" variant="ghost" tone="danger" onPress={() => stopScript(key)} />
        </>
      ) : (
        <IconButton icon="play" label={`Run ${label}`} tooltip="Run" size="xs" variant="ghost" tone="success" onPress={() => runScript(project, script.name)} />
      )}
      <IconButton
        icon="star"
        label={`${pinned ? 'Unpin' : 'Pin'} ${label}`}
        tooltip={pinned ? 'Unpin from Frequent' : 'Pin to Frequent'}
        size="xs"
        variant={pinned ? 'solid' : 'ghost'}
        tone={pinned ? 'warning' : 'neutral'}
        onPress={() => setPinned(key, !pinned)}
      />
    </Row>
  )
}

const ScriptRow = ({ project, script, extra }: RowProps) => (
  <Row justify="between" align="center" gap="xs">
    <Box grow shrink minWidth={0}>
      <Stack gap="none">
        <Row gap="xs" align="center">
          <Text weight="medium" truncate>{script.name}</Text>
          {read(runsByKey).has(keyOf(project, script.name)) ? <Badge tone="success">running</Badge> : null}
          {extra}
        </Row>
        <Text muted size="xs" truncate>{script.command}</Text>
      </Stack>
    </Box>
    <RunControls project={project} script={script} />
  </Row>
)

const ProjectGroup = ({ project }: { project: ScriptProject }) => (
  <Collapsible
    title={project.name}
    description={`${project.packageManager} · ${project.relPath}`}
    open={!read(collapsed).includes(project.path) || read(query).trim() !== ''}
    onChange={(open) => toggleProject(project.path, open)}
  >
    <Stack gap="xs">
      {project.scripts.map((script) => (
        <ScriptRow project={project} script={script} />
      ))}
    </Stack>
  </Collapsible>
)

const ScriptsView = () => {
  const projects = read(visibleProjects)
  return (
    <Stack gap="sm">
      <Input label="Search scripts" labelHidden type="search" placeholder="Search scripts…" value={read(query)} onChange={(value) => set(query, value)} />
      {projects.length === 0 ? (
        <EmptyState icon="search" title={read(query) ? 'No matching scripts' : 'No scripts found'} description="Scripts come from package.json files in this workspace." />
      ) : (
        projects.map((project) => <ProjectGroup project={project} />)
      )}
    </Stack>
  )
}

const FrequentItem = ({ row }: { row: FrequentRow }) => (
  <Stack gap="none">
    <ScriptRow
      project={row.project}
      script={{ name: row.script, command: row.command }}
      extra={row.count > 0 ? <Badge>{`×${row.count}`}</Badge> : null}
    />
    <Text muted size="xs">{row.project.name}</Text>
  </Stack>
)

const FrequentView = () => {
  const rows = read(frequentRows)
  if (rows.length === 0) {
    return <EmptyState icon="star" title="Nothing here yet" description="Run or pin scripts and they show up here." />
  }
  return (
    <Stack gap="sm">
      {rows.map((row) => <FrequentItem row={row} />)}
      <Row justify="end">
        <Button size="xs" variant="ghost" icon="delete" onPress={() => clearUsage()}>Reset run counts</Button>
      </Row>
    </Stack>
  )
}

const RunningItem = ({ run }: { run: RunEntry }) => {
  const label = `${run.script} (${run.projectName})`
  return (
    <Row justify="between" align="center" gap="xs">
      <Box grow shrink minWidth={0}>
        <Stack gap="none">
          <Text weight="medium" truncate>{run.script}</Text>
          <Text muted size="xs" truncate>{run.projectName}</Text>
        </Stack>
      </Box>
      <Row gap="none">
        <IconButton icon="terminal" label={`Focus ${label}`} tooltip="Focus terminal" size="xs" variant="ghost" onPress={() => focusScript(run.key)} />
        <IconButton icon="refresh" label={`Restart ${label}`} tooltip="Restart" size="xs" variant="ghost" onPress={() => restartScript(run.key)} />
        <IconButton icon="stop" label={`Stop ${label}`} tooltip="Stop" size="xs" variant="ghost" tone="danger" onPress={() => stopScript(run.key)} />
      </Row>
    </Row>
  )
}

const RunningView = () => {
  const runs = read(runner).runs
  if (runs.length === 0) {
    return <EmptyState icon="play" title="No scripts running" description="Scripts you start from this panel are listed here." />
  }
  return <Stack gap="sm">{runs.map((run) => <RunningItem run={run} />)}</Stack>
}

const Panel = () => {
  const scanned = read(scan)
  const failure = read(error)
  const running = read(runner).runs.length
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Stack gap="none">
          <Heading level={3}>Scripts</Heading>
          {scanned?.workspace ? <Text muted size="xs" truncate>{scanned.workspace.name}</Text> : null}
        </Stack>
        <IconButton icon="refresh" label="Refresh scripts" tooltip="Refresh" variant="ghost" onPress={refresh} />
      </Row>
      {failure ? <Callout tone="danger" title="Something went wrong">{failure}</Callout> : null}
      {scanned?.notice ? <Callout tone="warning" icon="info">{scanned.notice}</Callout> : null}
      {scanned && !scanned.notice ? (
        <Tabs label="View" value={read(tab)} onChange={(value) => set(tab, value as ViewTab)}>
          <Tab value="scripts" label="All" icon="blocks"><ScriptsView /></Tab>
          <Tab value="frequent" label="Frequent" icon="star"><FrequentView /></Tab>
          <Tab value="running" label={running ? `Running (${running})` : 'Running'} icon="play"><RunningView /></Tab>
        </Tabs>
      ) : null}
    </Stack>
  )
}

export default Panel
