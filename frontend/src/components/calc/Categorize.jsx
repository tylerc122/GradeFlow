import { useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "motion/react";
import { Check, GripVertical, X } from "lucide-react";
import Button from "../ui/Button";

const POOL = "__pool__";
const ease = [0.23, 1, 0.32, 1];

function scoreText(a) {
  if (a.status === "UPCOMING") return "Upcoming";
  return `${+Number(a.score).toFixed(2)} / ${+Number(a.total_points).toFixed(2)}`;
}

function Chip({ a, selected, onToggle, onRemove, hint, overlay, travel }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: a._id, disabled: overlay });
  const reduce = useReducedMotion();
  const Tag = overlay ? "div" : motion.div;
  const motionProps = overlay
    ? {}
    : {
        // Sorted with a button, an assignment travels from the pile into its category
        // (shared layout id). Dragged ones already went there under your finger, so they don't.
        layoutId: travel && !reduce ? `chip-${a._id}` : undefined,
        layout: reduce ? false : "position",
        initial: false,
        animate: { opacity: isDragging ? 0.35 : 1 },
        transition: { layout: { type: "spring", duration: 0.5, bounce: 0 }, opacity: { duration: 0.15 } },
      };
  return (
    <Tag
      ref={overlay ? undefined : setNodeRef}
      className="chip-a"
      data-selected={selected || undefined}
      data-overlay={overlay || undefined}
      data-upcoming={a.status === "UPCOMING" || undefined}
      {...motionProps}
    >
      <button
        type="button"
        className="chip-a-grip"
        aria-label={`Drag ${a.name}`}
        {...(overlay ? {} : listeners)}
        {...(overlay ? {} : attributes)}
      >
        <GripVertical aria-hidden />
      </button>
      <button type="button" className="chip-a-main" aria-pressed={!!selected} onClick={onToggle}>
        <span className="chip-a-check" aria-hidden>
          {selected && <Check />}
        </span>
        <span className="chip-a-name">{a.name}</span>
        {hint && <span className="chip-a-hint">→ {hint}</span>}
        <span className="chip-a-score tnum">{scoreText(a)}</span>
      </button>
      {!overlay && onRemove && (
        <button type="button" className="chip-a-x" aria-label={`Remove ${a.name}`} onClick={onRemove}>
          <X aria-hidden />
        </button>
      )}
    </Tag>
  );
}

function Zone({ id, title, meta, items, selected, onToggle, onRemove, onMoveHere, selCount, empty, pool, hintFor, dragged }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <section ref={setNodeRef} className={pool ? "zone zone-pool" : "zone"} data-over={isOver || undefined} aria-label={title}>
      <header className="zone-head">
        <div className="zone-title">
          <h3>{title}</h3>
          {meta && <span className="faint tnum">{meta}</span>}
        </div>
        <AnimatePresence>
          {selCount > 0 && (
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.1 } }}
              transition={{ duration: 0.16, ease }}
            >
              <Button size="sm" variant="secondary" onClick={onMoveHere}>
                Move {selCount} here
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
      </header>
      <div className="zone-body">
        {items.map((a) => (
          <Chip
            key={a._id}
            a={a}
            travel={!dragged.has(a._id)}
            selected={selected.has(a._id)}
            onToggle={() => onToggle(a._id)}
            onRemove={() => onRemove(a._id)}
            hint={hintFor?.(a)}
          />
        ))}
        {items.length === 0 && <p className="zone-empty faint">{empty}</p>}
      </div>
    </section>
  );
}

export default function Categorize({ categories, setCategories, uncategorized, setUncategorized, showErrors }) {
  const [selected, setSelected] = useState(() => new Set());
  const [activeId, setActiveId] = useState(null);
  const [dragged, setDragged] = useState(() => new Set());
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor)
  );

  const all = useMemo(
    () => [...uncategorized, ...categories.flatMap((c) => c.assignments || [])],
    [uncategorized, categories]
  );
  const byId = useMemo(() => new Map(all.map((a) => [a._id, a])), [all]);
  const catNames = categories.map((c) => c.name);
  const suggestionFor = (a) => {
    if (!a.suggested_category) return null;
    return catNames.find((n) => n.toLowerCase() === a.suggested_category.toLowerCase()) || null;
  };
  const suggestable = uncategorized.filter((a) => suggestionFor(a));

  const move = (ids, target, byDrag = false) => {
    setDragged(byDrag ? new Set(ids) : new Set());
    const set = new Set(ids);
    const moving = ids.map((id) => byId.get(id)).filter(Boolean);
    const strip = (list) => (list || []).filter((a) => !set.has(a._id));
    setUncategorized(target === POOL ? [...strip(uncategorized), ...moving] : strip(uncategorized));
    setCategories(
      categories.map((c) => ({
        ...c,
        assignments: c.name === target ? [...strip(c.assignments), ...moving] : strip(c.assignments),
      }))
    );
    setSelected(new Set());
  };

  const remove = (id) => {
    setUncategorized(uncategorized.filter((a) => a._id !== id));
    setCategories(categories.map((c) => ({ ...c, assignments: (c.assignments || []).filter((a) => a._id !== id) })));
    setSelected((s) => {
      const n = new Set(s);
      n.delete(id);
      return n;
    });
  };

  const applySuggestions = () => {
    setDragged(new Set());
    const assign = new Map();
    for (const a of uncategorized) {
      const name = suggestionFor(a);
      if (name) assign.set(a._id, name);
    }
    setCategories(
      categories.map((c) => ({
        ...c,
        assignments: [...(c.assignments || []), ...uncategorized.filter((a) => assign.get(a._id) === c.name)],
      }))
    );
    setUncategorized(uncategorized.filter((a) => !assign.has(a._id)));
  };

  const toggle = (id) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const onDragEnd = ({ active, over }) => {
    setActiveId(null);
    if (!over) return;
    const ids = selected.has(active.id) ? [...selected] : [active.id];
    move(ids, over.id, true);
  };

  const active = activeId ? byId.get(activeId) : null;
  const dragCount = active && selected.has(activeId) ? selected.size : 1;
  const sorted = all.length - uncategorized.length;

  return (
    <div className="categorize">
      <div className="step-head step-head-row">
        <div>
          <h2 className="step-title">Sort your assignments</h2>
          <p className="step-sub">
            Drag each assignment into its category, or tap a few to select them and move them together.
          </p>
        </div>
        <div className="categorize-actions">
          <Button variant="primary" onClick={applySuggestions} disabled={!suggestable.length}>
            {suggestable.length ? <>Sort <span className="tnum">{suggestable.length}</span> for me</> : "Nothing to guess"}
          </Button>
          <Button
            variant="ghost"
            disabled={!uncategorized.length}
            onClick={() =>
              setSelected((s) => (s.size === uncategorized.length ? new Set() : new Set(uncategorized.map((a) => a._id))))
            }
          >
            {uncategorized.length && selected.size === uncategorized.length ? "Clear selection" : "Select all unsorted"}
          </Button>
        </div>
      </div>

      <div className="sort-progress" aria-live="polite">
        <div className="sort-progress-track" aria-hidden>
          <motion.div
            className="sort-progress-fill"
            initial={false}
            animate={{ scaleX: all.length ? sorted / all.length : 0 }}
            transition={{ type: "spring", duration: 0.5, bounce: 0 }}
          />
        </div>
        <span className="tnum faint">
          {sorted} of {all.length} sorted
        </span>
      </div>

      {showErrors && uncategorized.length > 0 && (
        <p className="callout callout-bad" role="alert">
          {uncategorized.length} {uncategorized.length === 1 ? "assignment still needs" : "assignments still need"} a
          category. Sort or remove {uncategorized.length === 1 ? "it" : "them"} to continue.
        </p>
      )}

      <DndContext
        sensors={sensors}
        onDragStart={({ active }) => setActiveId(active.id)}
        onDragCancel={() => setActiveId(null)}
        onDragEnd={onDragEnd}
      >
        <LayoutGroup>
        <div className="sort-grid">
          <Zone
            id={POOL}
            pool
            title="Unsorted"
            meta={uncategorized.length || null}
            items={uncategorized}
            selected={selected}
            onToggle={toggle}
            onRemove={remove}
            onMoveHere={() => move([...selected], POOL)}
            selCount={[...selected].filter((id) => !uncategorized.some((a) => a._id === id)).length}
            empty="All sorted. Nice."
            hintFor={(a) => suggestionFor(a)}
            dragged={dragged}
          />
          <div className="zones">
            {categories.map((c) => (
              <Zone
                key={c.name}
                id={c.name}
                title={c.name}
                meta={`${c.weight}%`}
                items={c.assignments || []}
                selected={selected}
                onToggle={toggle}
                onRemove={remove}
                onMoveHere={() => move([...selected], c.name)}
                selCount={[...selected].filter((id) => !(c.assignments || []).some((a) => a._id === id)).length}
                empty="Drop assignments here"
                dragged={dragged}
              />
            ))}
          </div>
        </div>
        </LayoutGroup>
        <DragOverlay dropAnimation={{ duration: 180, easing: "cubic-bezier(0.23, 1, 0.32, 1)" }}>
          {active ? (
            <div className="chip-overlay-wrap">
              <Chip a={active} overlay selected={selected.has(active._id)} />
              {dragCount > 1 && <span className="chip-count tnum">{dragCount}</span>}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
