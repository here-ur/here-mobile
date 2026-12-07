export type Point = { identifier: number; pageX: number; pageY: number };
export type Pose = { x: number; y: number; scale: number };
export type Bounds = { width: number; height: number; radius: number };
export type Grip = { ids: number[]; x: number; y: number; distance: number; pose: Pose };

export function clamp(value: number, min: number, max: number) {
  'worklet';
  return Math.max(min, Math.min(max, value));
}
export function fitPose(pose: Pose, bounds: Bounds, allowPressure = false): Pose {
  'worklet';
  const maxScale = Math.max(.7, Math.min(2.8, (bounds.width - 32) / (bounds.radius * 2), (bounds.height - 32) / (bounds.radius * 2)));
  const scale = clamp(pose.scale, .7, maxScale);
  const radius = bounds.radius * scale;
  // Keep a small amount of finger travel outside the wall to load the surface.
  const edge = allowPressure ? radius * .65 : radius;
  const limitX = Math.max(0, bounds.width / 2 - edge);
  const limitY = Math.max(0, bounds.height / 2 - edge);
  return { x: clamp(pose.x, -limitX, limitX), y: clamp(pose.y, -limitY, limitY), scale };
}
export function grip(points: readonly Point[], pose: Pose): Grip {
  'worklet';
  const pair = points.slice(0, 2);
  return {
    ids: pair.map(p => p.identifier),
    x: pair.reduce((sum, p) => sum + p.pageX, 0) / Math.max(1, pair.length),
    y: pair.reduce((sum, p) => sum + p.pageY, 0) / Math.max(1, pair.length),
    distance: pair.length === 2 ? Math.hypot(pair[0].pageX - pair[1].pageX, pair[0].pageY - pair[1].pageY) : 0,
    pose,
  };
}
export function moveGrip(previous: Grip, points: readonly Point[], pose: Pose, bounds: Bounds) {
  'worklet';
  // Retain the original fingers when a third touch arrives. Rebase when a finger
  // leaves or pinch starts, so one/two-finger transitions never teleport.
  const retained = previous.ids.flatMap(id => points.filter(p => p.identifier === id));
  const selected = [...retained, ...points.filter(p => !previous.ids.includes(p.identifier))].slice(0, 2);
  const next = grip(selected, pose);
  if (next.ids.join(',') !== previous.ids.join(',')) return { grip: next, pose };
  return {
    grip: previous,
    pose: fitPose({
      x: previous.pose.x + next.x - previous.x,
      y: previous.pose.y + next.y - previous.y,
      scale: previous.distance > 8 ? previous.pose.scale * next.distance / previous.distance : previous.pose.scale,
    }, bounds, true),
  };
}
