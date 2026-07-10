import { useDashboardData } from '@/hooks/useDashboardData';
import { enrichAuftraege } from '@/lib/enrich';
import type { EnrichedAuftraege } from '@/types/enriched';
import { APP_IDS, LOOKUP_OPTIONS } from '@/types/app';
import { LivingAppsService } from '@/services/livingAppsService';
import { lookupKey } from '@/lib/formatters';
import { gruss, namen, undoToast, useClock } from '@/lib/polish';
import { useState, useMemo, useCallback } from 'react';
import { format, parseISO, isBefore, isToday } from 'date-fns';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import {
  IconAlertCircle, IconTool, IconRefresh, IconCheck,
  IconPlus, IconAlertTriangle, IconClipboardList,
  IconMapPin, IconUser, IconClockHour4,
} from '@tabler/icons-react';
import { DashboardGrid } from '@/components/DashboardGrid';
import { WorkList } from '@/components/WorkList';
import { HeroBanner } from '@/components/HeroBanner';
import { StatStrip, StatStripItem } from '@/components/StatCard';
import {
  KanbanWidget,
  KanbanSkeleton,
  KanbanError,
  type KanbanCard,
  type KanbanColumn,
  type KanbanTone,
} from '@/components/widgets/KanbanWidget';
import {
  MapWidget,
  MapSkeleton,
  MapError,
  MapRouteLinks,
  type MapMarker,
  type MapTone,
} from '@/components/widgets/MapWidget';
import {
  RecordOverlay,
  RecordHeader,
  RecordSection,
  RecordField,
  RecordAttachments,
  useRecordOverlayStack,
} from '@/components/widgets/RecordView';
import { AuftraegeDialog } from '@/components/dialogs/AuftraegeDialog';
import { AI_PHOTO_SCAN, AI_PHOTO_LOCATION } from '@/config/ai-features';

const APPGROUP_ID = '6a50eac2c46de7b32b39dd49';
const REPAIR_ENDPOINT = '/claude/build/repair';

// Kanban columns from the schema's lookup values — order follows workflow
const KANBAN_COLUMNS: KanbanColumn[] = (LOOKUP_OPTIONS['auftraege']?.['status'] ?? []).map(o => ({
  key: o.key,
  label: o.label,
}));

function toneForStatus(status: string | undefined): KanbanTone {
  if (status === 'in_bearbeitung') return 'primary';
  if (status === 'abgeschlossen') return 'success';
  if (status === 'storniert') return 'default';
  return 'warning'; // offen → needs attention
}

function mapToneForStatus(status: string | undefined): MapTone {
  if (status === 'in_bearbeitung') return 'primary';
  if (status === 'abgeschlossen') return 'success';
  if (status === 'storniert') return 'default';
  return 'warning';
}

function prioritaetLabel(key: string | undefined): string {
  if (key === 'dringend') return 'Dringend';
  if (key === 'hoch') return 'Hoch';
  if (key === 'mittel') return 'Mittel';
  return 'Niedrig';
}

export default function DashboardOverview() {
  const clock = useClock();

  const {
    mitarbeiter, auftraege, setAuftraege,
    mitarbeiterMap,
    loading, error, fetchAll,
  } = useDashboardData();

  const enrichedAuftraege = useMemo(
    () => enrichAuftraege(auftraege, { mitarbeiterMap }),
    [auftraege, mitarbeiterMap],
  );

  // Status filter from KPI strip (null = show all)
  const [statusFilter, setStatusFilter] = useState<string | null>(null);

  // Overlay stack for both kanban card clicks and map marker clicks
  const overlay = useRecordOverlayStack<{ type: 'auftrag'; id: string }>();

  // Dialog state
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<EnrichedAuftraege | null>(null);
  const [createDefaults, setCreateDefaults] = useState<Record<string, unknown>>({});

  // ── Derived data ──────────────────────────────────────────────────────
  const now = clock;

  const offene = useMemo(
    () => enrichedAuftraege.filter(a => lookupKey(a.fields.status) === 'offen'),
    [enrichedAuftraege],
  );
  const inBearbeitung = useMemo(
    () => enrichedAuftraege.filter(a => lookupKey(a.fields.status) === 'in_bearbeitung'),
    [enrichedAuftraege],
  );
  const ueberfaellige = useMemo(
    () =>
      enrichedAuftraege.filter(a => {
        const status = lookupKey(a.fields.status);
        if (status === 'abgeschlossen' || status === 'storniert') return false;
        if (!a.fields.faelligkeitsdatum) return false;
        try {
          return isBefore(parseISO(a.fields.faelligkeitsdatum), now);
        } catch {
          return false;
        }
      }),
    [enrichedAuftraege, now],
  );
  const heuteFaellig = useMemo(
    () =>
      enrichedAuftraege.filter(a => {
        const status = lookupKey(a.fields.status);
        if (status === 'abgeschlossen' || status === 'storniert') return false;
        if (!a.fields.faelligkeitsdatum) return false;
        try {
          return isToday(parseISO(a.fields.faelligkeitsdatum));
        } catch {
          return false;
        }
      }),
    [enrichedAuftraege],
  );

  // ── Card data for kanban ──────────────────────────────────────────────
  const kanbanCards = useMemo<KanbanCard[]>(
    () =>
      enrichedAuftraege.map(a => {
        const status = lookupKey(a.fields.status) ?? KANBAN_COLUMNS[0]?.key ?? '';
        const prio = lookupKey(a.fields.prioritaet);
        const isUeberfaellig = ueberfaellige.some(u => u.record_id === a.record_id);
        return {
          id: `auftrag:${a.record_id}`,
          column: status,
          title: a.fields.titel ?? 'Ohne Titel',
          subtitle: [
            prio === 'dringend' || prio === 'hoch' ? prioritaetLabel(prio) : null,
            a.mitarbeiterName || null,
            a.fields.faelligkeitsdatum
              ? format(parseISO(a.fields.faelligkeitsdatum), 'dd.MM. HH:mm')
              : null,
          ].filter(Boolean).join(' · '),
          tone: isUeberfaellig ? 'destructive' : toneForStatus(status),
        } satisfies KanbanCard;
      }),
    [enrichedAuftraege, ueberfaellige],
  );

  // Filtered cards for StatStrip filter
  const filteredCards = useMemo(() => {
    if (!statusFilter) return kanbanCards;
    return kanbanCards.filter(c => c.column === statusFilter);
  }, [kanbanCards, statusFilter]);

  // Map markers
  const markers = useMemo<MapMarker[]>(
    () =>
      enrichedAuftraege.flatMap(a => {
        const geo = a.fields.standort;
        if (!geo) return [];
        const status = lookupKey(a.fields.status);
        return [{
          id: `auftrag:${a.record_id}`,
          lat: geo.lat,
          long: geo.long,
          title: a.fields.titel ?? 'Ohne Titel',
          subtitle: a.mitarbeiterName || geo.info,
          tone: mapToneForStatus(status),
          icon: 'tool' as const,
        }];
      }),
    [enrichedAuftraege],
  );

  // ── Write helpers ─────────────────────────────────────────────────────
  const advanceStatus = useCallback(
    async (a: EnrichedAuftraege, newStatus: string) => {
      const prevStatus = a.fields.status;
      setAuftraege(prev =>
        prev.map(r =>
          r.record_id === a.record_id
            ? { ...r, fields: { ...r.fields, status: { key: newStatus, label: newStatus } } }
            : r,
        ),
      );
      undoToast(
        `"${a.fields.titel}" auf „${KANBAN_COLUMNS.find(c => c.key === newStatus)?.label ?? newStatus}" gesetzt`,
        async () => {
          setAuftraege(prev =>
            prev.map(r =>
              r.record_id === a.record_id
                ? { ...r, fields: { ...r.fields, status: prevStatus } }
                : r,
            ),
          );
          await LivingAppsService.updateAuftraegeEntry(a.record_id, { status: typeof prevStatus === 'object' && prevStatus !== null ? (prevStatus as { key: string }).key : prevStatus });
        },
      );
      try {
        await LivingAppsService.updateAuftraegeEntry(a.record_id, { status: newStatus });
      } catch {
        await fetchAll();
      }
    },
    [setAuftraege, fetchAll],
  );

  const moveCard = useCallback(
    async (cardId: string, newColumn: string): Promise<string | void> => {
      const rid = cardId.split(':')[1];
      if (!rid) return;
      const auftrag = enrichedAuftraege.find(a => a.record_id === rid);
      if (!auftrag) return;
      await advanceStatus(auftrag, newColumn);
    },
    [enrichedAuftraege, advanceStatus],
  );

  // ── Context line ──────────────────────────────────────────────────────
  const contextLine = useMemo(() => {
    const urgentNames = namen(ueberfaellige.map(a => a.fields.titel ?? ''));
    if (ueberfaellige.length > 0) {
      return `${urgentNames} ${ueberfaellige.length === 1 ? 'ist überfällig' : 'sind überfällig'} — sofort handeln.`;
    }
    if (heuteFaellig.length > 0) {
      const todayNames = namen(heuteFaellig.map(a => a.fields.titel ?? ''));
      return `${todayNames} ${heuteFaellig.length === 1 ? 'ist heute fällig' : 'sind heute fällig'}.`;
    }
    if (inBearbeitung.length > 0) {
      return `${inBearbeitung.length} ${inBearbeitung.length === 1 ? 'Auftrag' : 'Aufträge'} in Bearbeitung — alles im Zeitplan.`;
    }
    return 'Keine offenen Aufträge — bereit für neue Aufgaben.';
  }, [ueberfaellige, heuteFaellig, inBearbeitung]);

  // ── Overlay record lookup ─────────────────────────────────────────────
  const overlayRecord = overlay.top
    ? enrichedAuftraege.find(a => a.record_id === overlay.top!.id)
    : undefined;

  if (loading) return <DashboardSkeleton />;
  if (error) return <DashboardError error={error} onRetry={fetchAll} />;

  const dringend = enrichedAuftraege.filter(a => lookupKey(a.fields.prioritaet) === 'dringend' && lookupKey(a.fields.status) !== 'abgeschlossen' && lookupKey(a.fields.status) !== 'storniert');
  const abgeschlossen = enrichedAuftraege.filter(a => lookupKey(a.fields.status) === 'abgeschlossen');

  return (
    <>
      {/* Page header */}
      <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-foreground truncate">{gruss(clock)}</h1>
          <p className="text-sm text-muted-foreground mt-0.5 max-w-prose">{contextLine}</p>
        </div>
        <Button
          onClick={() => {
            setEditingRecord(null);
            setCreateDefaults({});
            setDialogOpen(true);
          }}
          className="shrink-0"
        >
          <IconPlus size={16} className="mr-1.5 shrink-0" />
          Neuer Auftrag
        </Button>
      </div>

      <DashboardGrid
        variant="wide"
        hero={
          ueberfaellige.length > 0 ? (
            <HeroBanner
              icon={<IconAlertTriangle size={18} />}
              tone="destructive"
              action={{
                label: 'In Bearbeitung setzen',
                onClick: () => {
                  const first = ueberfaellige[0];
                  if (first) void advanceStatus(first, 'in_bearbeitung');
                },
              }}
            >
              <b>{namen(ueberfaellige.map(a => a.fields.titel ?? ''))}</b>{' '}
              {ueberfaellige.length === 1 ? 'ist überfällig' : 'sind überfällig'} —
              sofort bearbeiten.
            </HeroBanner>
          ) : undefined
        }
        kpis={
          <StatStrip>
            <StatStripItem
              title="Offen"
              value={offene.length}
              icon={<IconClipboardList size={18} />}
              tone={offene.length > 0 ? 'warning' : 'default'}
              onClick={() => setStatusFilter(f => f === 'offen' ? null : 'offen')}
              active={statusFilter === 'offen'}
            />
            <StatStripItem
              title="In Bearbeitung"
              value={inBearbeitung.length}
              icon={<IconClockHour4 size={18} />}
              tone={inBearbeitung.length > 0 ? 'primary' : 'default'}
              onClick={() => setStatusFilter(f => f === 'in_bearbeitung' ? null : 'in_bearbeitung')}
              active={statusFilter === 'in_bearbeitung'}
            />
            <StatStripItem
              title="Dringend"
              value={dringend.length}
              icon={<IconAlertTriangle size={18} />}
              tone={dringend.length > 0 ? 'destructive' : 'default'}
            />
            <StatStripItem
              title="Abgeschlossen"
              value={abgeschlossen.length}
              icon={<IconCheck size={18} />}
              tone="success"
            />
          </StatStrip>
        }
        primary={
          <KanbanWidget
            cards={filteredCards}
            columns={KANBAN_COLUMNS}
            defaultCollapsed={['storniert']}
            onCardClick={card => {
              const rid = card.id.split(':')[1] ?? '';
              overlay.replace({ type: 'auftrag', id: rid });
            }}
            onCardMove={moveCard}
            onAddCard={column => {
              setEditingRecord(null);
              setCreateDefaults({ status: column });
              setDialogOpen(true);
            }}
          />
        }
        aside={
          <>
            {/* Map: Standorte der aktiven Aufträge */}
            <div className="rounded-2xl overflow-hidden border bg-card shadow-sm">
              <div className="px-4 pt-3 pb-2 flex items-center gap-2">
                <IconMapPin size={16} className="shrink-0 text-muted-foreground" />
                <span className="text-sm font-semibold text-foreground">Standorte</span>
              </div>
              {markers.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-8 text-center px-4">
                  <IconMapPin size={32} className="text-muted-foreground mb-2" stroke={1.5} />
                  <p className="text-sm text-muted-foreground">Noch keine Standorte hinterlegt</p>
                </div>
              ) : (
                <MapWidget
                  markers={markers}
                  legend={[
                    { label: 'Offen', tone: 'warning' },
                    { label: 'In Bearbeitung', tone: 'primary' },
                    { label: 'Abgeschlossen', tone: 'success' },
                    { label: 'Storniert', tone: 'default' },
                  ]}
                  onMarkerClick={marker => {
                    const rid = marker.id.split(':')[1] ?? '';
                    overlay.replace({ type: 'auftrag', id: rid });
                  }}
                />
              )}
            </div>

            {/* WorkList: Heute fällig & überfällig */}
            <WorkList
              title="Heute fällig & überfällig"
              icon={<IconClockHour4 size={16} className="shrink-0" />}
              items={[...ueberfaellige, ...heuteFaellig.filter(a => !ueberfaellige.some(u => u.record_id === a.record_id))].map(a => ({
                id: a.record_id,
                title: a.fields.titel ?? 'Ohne Titel',
                secondLine: (
                  <>
                    {ueberfaellige.some(u => u.record_id === a.record_id) ? (
                      <span className="font-medium text-destructive">Überfällig</span>
                    ) : (
                      <span className="font-medium text-amber-600">Heute fällig</span>
                    )}
                    {a.mitarbeiterName && (
                      <span className="text-muted-foreground"> · {a.mitarbeiterName}</span>
                    )}
                  </>
                ),
                icon: <IconUser size={14} className="shrink-0 text-muted-foreground" />,
                action: {
                  label: lookupKey(a.fields.status) === 'offen' ? '▶ Starten' : '✓ Abschließen',
                  onClick: () => {
                    const newStatus = lookupKey(a.fields.status) === 'offen' ? 'in_bearbeitung' : 'abgeschlossen';
                    void advanceStatus(a, newStatus);
                  },
                },
              }))}
              onItemClick={id => overlay.replace({ type: 'auftrag', id })}
              empty={{
                text: 'Alle Aufträge im Zeitplan — kein Handlungsbedarf.',
                action: { label: 'Neuer Auftrag', onClick: () => { setEditingRecord(null); setCreateDefaults({}); setDialogOpen(true); } },
              }}
            />
          </>
        }
      />

      {/* Record overlay */}
      <RecordOverlay
        open={overlay.open}
        onClose={overlay.close}
        ariaLabel="Auftrag"
        onEdit={
          overlayRecord
            ? () => {
                setEditingRecord(overlayRecord);
                setDialogOpen(true);
                overlay.close();
              }
            : undefined
        }
        footer={
          overlayRecord &&
          (() => {
            const status = lookupKey(overlayRecord.fields.status);
            if (status === 'abgeschlossen' || status === 'storniert') return null;
            const nextStatus = status === 'offen' ? 'in_bearbeitung' : 'abgeschlossen';
            const nextLabel = status === 'offen' ? '▶ In Bearbeitung' : '✓ Abschließen';
            return (
              <Button
                size="sm"
                onClick={() => {
                  void advanceStatus(overlayRecord, nextStatus);
                  overlay.close();
                }}
              >
                {nextLabel}
              </Button>
            );
          })()
        }
      >
        {overlayRecord && (
          <>
            <RecordHeader
              title={overlayRecord.fields.titel ?? 'Ohne Titel'}
              subtitle={overlayRecord.fields.status?.label}
              badges={
                overlayRecord.fields.prioritaet ? (
                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                    lookupKey(overlayRecord.fields.prioritaet) === 'dringend'
                      ? 'bg-red-100 text-red-700'
                      : lookupKey(overlayRecord.fields.prioritaet) === 'hoch'
                      ? 'bg-amber-100 text-amber-700'
                      : 'bg-muted text-muted-foreground'
                  }`}>
                    {overlayRecord.fields.prioritaet.label}
                  </span>
                ) : undefined
              }
            />
            <RecordSection title="Details" cols={2}>
              <RecordField
                label="Status"
                value={overlayRecord.fields.status}
                format="pill"
              />
              <RecordField
                label="Priorität"
                value={overlayRecord.fields.prioritaet}
                format="pill"
              />
              <RecordField
                label="Fällig am"
                value={overlayRecord.fields.faelligkeitsdatum}
                format="datetime"
              />
              <RecordField
                label="Zuständig"
                value={overlayRecord.mitarbeiterName || '—'}
              />
            </RecordSection>
            {overlayRecord.fields.beschreibung && (
              <RecordSection title="Beschreibung">
                <RecordField label="" value={overlayRecord.fields.beschreibung} format="longtext" />
              </RecordSection>
            )}
            {overlayRecord.fields.notizen && (
              <RecordSection title="Notizen">
                <RecordField label="" value={overlayRecord.fields.notizen} format="longtext" />
              </RecordSection>
            )}
            {overlayRecord.fields.standort && (
              <RecordSection title="Standort" cols={2}>
                <RecordField label="Adresse" value={overlayRecord.fields.standort.info ?? '—'} />
                <MapRouteLinks lat={overlayRecord.fields.standort.lat} long={overlayRecord.fields.standort.long} />
              </RecordSection>
            )}
            <RecordAttachments appId={APP_IDS.AUFTRAEGE} recordId={overlayRecord.record_id} />
          </>
        )}
      </RecordOverlay>

      {/* Create / Edit dialog */}
      <AuftraegeDialog
        open={dialogOpen}
        onClose={() => {
          setDialogOpen(false);
          setEditingRecord(null);
          setCreateDefaults({});
        }}
        onSubmit={async fields => {
          if (editingRecord) {
            await LivingAppsService.updateAuftraegeEntry(editingRecord.record_id, fields);
          } else {
            await LivingAppsService.createAuftraegeEntry(fields);
          }
          await fetchAll();
        }}
        defaultValues={editingRecord?.fields ?? createDefaults}
        recordId={editingRecord?.record_id}
        mitarbeiterList={mitarbeiter}
        enablePhotoScan={AI_PHOTO_SCAN['Auftraege']}
        enablePhotoLocation={AI_PHOTO_LOCATION['Auftraege']}
      />
    </>
  );
}

// ── Skeleton & Error ────────────────────────────────────────────────────
function DashboardSkeleton() {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-9 w-36" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}
      </div>
      <Skeleton className="h-64 rounded-2xl" />
    </div>
  );
}

function DashboardError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const [repairing, setRepairing] = useState(false);
  const [repairStatus, setRepairStatus] = useState('');
  const [repairDone, setRepairDone] = useState(false);
  const [repairFailed, setRepairFailed] = useState(false);

  const handleRepair = async () => {
    setRepairing(true);
    setRepairStatus('Reparatur wird gestartet...');
    setRepairFailed(false);

    const errorContext = JSON.stringify({
      type: 'data_loading',
      message: error.message,
      stack: (error.stack ?? '').split('\n').slice(0, 10).join('\n'),
      url: window.location.href,
    });

    try {
      const resp = await fetch(REPAIR_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ appgroup_id: APPGROUP_ID, error_context: errorContext }),
      });

      if (!resp.ok || !resp.body) {
        setRepairing(false);
        setRepairFailed(true);
        return;
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const raw of lines) {
          const line = raw.trim();
          if (!line.startsWith('data: ')) continue;
          const content = line.slice(6);
          if (content.startsWith('[STATUS]')) {
            setRepairStatus(content.replace(/^\[STATUS]\s*/, ''));
          }
          if (content.startsWith('[DONE]')) {
            setRepairDone(true);
            setRepairing(false);
          }
          if (content.startsWith('[ERROR]') && !content.includes('Dashboard-Links')) {
            setRepairFailed(true);
          }
        }
      }
    } catch {
      setRepairing(false);
      setRepairFailed(true);
    }
  };

  if (repairDone) {
    return (
      <div className="flex flex-col items-center justify-center py-24 gap-4">
        <div className="w-12 h-12 rounded-2xl bg-green-500/10 flex items-center justify-center">
          <IconCheck size={22} className="text-green-500" />
        </div>
        <div className="text-center">
          <h3 className="font-semibold text-foreground mb-1">Dashboard repariert</h3>
          <p className="text-sm text-muted-foreground max-w-xs">Das Problem wurde behoben. Bitte lade die Seite neu.</p>
        </div>
        <Button size="sm" onClick={() => window.location.reload()}>
          <IconRefresh size={14} className="mr-1" />Neu laden
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center py-24 gap-4">
      <div className="w-12 h-12 rounded-2xl bg-destructive/10 flex items-center justify-center">
        <IconAlertCircle size={22} className="text-destructive" />
      </div>
      <div className="text-center">
        <h3 className="font-semibold text-foreground mb-1">Fehler beim Laden</h3>
        <p className="text-sm text-muted-foreground max-w-xs">
          {repairing ? repairStatus : error.message}
        </p>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={onRetry} disabled={repairing}>Erneut versuchen</Button>
        <Button size="sm" onClick={handleRepair} disabled={repairing}>
          {repairing
            ? <span className="inline-block w-3.5 h-3.5 border-2 border-primary-foreground/30 border-t-primary-foreground rounded-full animate-spin mr-1" />
            : <IconTool size={14} className="mr-1" />}
          {repairing ? 'Reparatur läuft...' : 'Dashboard reparieren'}
        </Button>
      </div>
      {repairFailed && <p className="text-sm text-destructive">Automatische Reparatur fehlgeschlagen. Bitte kontaktiere den Support.</p>}
    </div>
  );
}
