import { mapRoomKey, planRoomLabel } from "@/widgets/facilities";
import type { Room } from "@fesmu/contract/facilities/service/room.service_pb";
import type { FC } from "react";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import building from "./model/building-1.json";
import { pickMapRoom, visibleLabels } from "./infrastructure-map.model";

/* Floor plans of Учебный корпус № 1 from the building's digital model
 * (university_model.html): a rough vectorisation of the printed plans, in
 * relative units, not metres. A plan room is tied to a room in the database
 * by floor and number ("ауд. 210А" ↔ 210А), named ones by name. */

type Point = [number, number];
interface ModelRoom {
    number: string;
    name: string;
    kind: string;
    polygon: Point[];
}
interface ModelFloor {
    floor: number;
    outline: Point[];
    rooms: ModelRoom[];
    walls: [number, number, number, number][];
}
const FLOORS = (building as unknown as { floors: ModelFloor[] }).floors;

const FLOOR_GAP = 46;
const ROOM_HEIGHT = 4;
const WALL_HEIGHT = 9;
const WALL_THICKNESS = 1;

const COLOR = {
    slab: 0x94a3b8,
    wall: 0x64748b,
    space: 0xcbd5e1,
    room: 0xe2e8f0,
    match: 0x0ea5e9,
    selected: 0xf59e0b,
    hover: 0x1e3a5f,
};

const planBounds = () => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const floor of FLOORS)
        for (const [x, y] of floor.outline) {
            minX = Math.min(minX, x); maxX = Math.max(maxX, x);
            minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        }
    return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, width: maxX - minX };
};

/** Plan polygon → shape in the horizontal plane once rotated by +90° about X:
 * plan x stays x, plan y becomes scene z, extrusion goes down (hence the lift). */
const toShape = (polygon: Point[], cx: number, cy: number) =>
    new THREE.Shape(polygon.map(([x, y]) => new THREE.Vector2(x - cx, y - cy)));

interface RoomMesh {
    mesh: THREE.Mesh<THREE.ExtrudeGeometry, THREE.MeshStandardMaterial>;
    key: string;
    tag?: HTMLSpanElement;
    facility?: Room;
    floor: number;
    base: number;
}

interface InfrastructureModelProps {
    /** Rooms that pass the page filter; they are drawn highlighted. */
    highlighted: ReadonlySet<string>;
    /** Floors to show; empty shows the whole building. */
    floors: number[];
    facilities?: ReadonlyMap<string, Room>;
    selectedFacility?: string;
    onSelect: (facilityId?: string) => void;
}

const InfrastructureModel: FC<InfrastructureModelProps> = ({ highlighted, floors, facilities, selectedFacility, onSelect }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const tooltipRef = useRef<HTMLDivElement>(null);
    const sceneRef = useRef<{
        rooms: RoomMesh[];
        floorGroups: Map<number, THREE.Group>;
        labels: Map<number, CSS2DObject[]>;
        controls: OrbitControls;
        invalidate: () => void;
    } | undefined>(undefined);
    const onSelectRef = useRef(onSelect);
    useEffect(() => {
        onSelectRef.current = onSelect;
    }, [onSelect]);

    // The scene is built once per room list; filter and selection changes only
    // recolour or hide what is already there.
    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const { cx, cy, width } = planBounds();
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(40, 1, 1, 10000);

        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        container.appendChild(renderer.domElement);

        const labelRenderer = new CSS2DRenderer();
        labelRenderer.domElement.style.position = "absolute";
        labelRenderer.domElement.style.inset = "0";
        labelRenderer.domElement.style.pointerEvents = "none";
        container.appendChild(labelRenderer.domElement);

        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.maxPolarAngle = Math.PI / 2.05;
        controls.target.set(0, FLOOR_GAP * 2, 0);

        scene.add(new THREE.HemisphereLight(0xffffff, 0x94a3b8, 2.2));
        const sun = new THREE.DirectionalLight(0xffffff, 1.6);
        sun.position.set(-300, 800, 500);
        scene.add(sun);

        const rooms: RoomMesh[] = [];
        const floorGroups = new Map<number, THREE.Group>();
        const labels = new Map<number, CSS2DObject[]>();
        const wallGeometry = new THREE.BoxGeometry(1, WALL_HEIGHT, WALL_THICKNESS);
        const wallMaterial = new THREE.MeshStandardMaterial({ color: COLOR.wall, transparent: true, opacity: 0.55 });
        const slabMaterial = new THREE.MeshStandardMaterial({ color: COLOR.slab, transparent: true, opacity: 0.35, side: THREE.DoubleSide });

        for (const floor of FLOORS) {
            const group = new THREE.Group();
            group.position.y = (floor.floor - 1) * FLOOR_GAP;
            floorGroups.set(floor.floor, group);
            scene.add(group);

            const slab = new THREE.Mesh(new THREE.ShapeGeometry(toShape(floor.outline, cx, cy)), slabMaterial);
            slab.rotation.x = Math.PI / 2;
            group.add(slab);

            const floorLabels: CSS2DObject[] = [];
            for (const room of floor.rooms) {
                const label = planRoomLabel(room);
                const key = mapRoomKey(floor.floor, label);
                const facility = label ? facilities?.get(key) : undefined;
                const isRoom = room.kind === "room" || Boolean(facility);
                const height = isRoom ? ROOM_HEIGHT : 1;
                const base = isRoom ? COLOR.room : COLOR.space;

                const geometry = new THREE.ExtrudeGeometry(toShape(room.polygon, cx, cy), { depth: height, bevelEnabled: false });
                const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: base }));
                mesh.rotation.x = Math.PI / 2;
                mesh.position.y = height + 0.2;
                group.add(mesh);
                const contour: RoomMesh = { mesh, key, facility, floor: floor.floor, base };
                rooms.push(contour);

                if (facility?.roomNumber) {
                    const xs = room.polygon.map(([x]) => x), ys = room.polygon.map(([, y]) => y);
                    const tag = document.createElement("span");
                    tag.textContent = room.number;
                    tag.className = "rounded-md bg-background px-1 text-sm font-medium text-foreground tabular-nums ring-1 ring-input data-[selected]:bg-primary data-[selected]:text-primary-foreground data-[hovered]:bg-primary data-[hovered]:text-primary-foreground";
                    contour.tag = tag;
                    const object = new CSS2DObject(tag);
                    object.position.set((Math.min(...xs) + Math.max(...xs)) / 2 - cx, height + 1, (Math.min(...ys) + Math.max(...ys)) / 2 - cy);
                    object.visible = false;
                    group.add(object);
                    floorLabels.push(object);
                }
            }
            labels.set(floor.floor, floorLabels);

            const walls = new THREE.InstancedMesh(wallGeometry, wallMaterial, floor.walls.length);
            const matrix = new THREE.Matrix4();
            floor.walls.forEach(([ax, ay, bx, by], index) => {
                const length = Math.hypot(bx - ax, by - ay) || 0.1;
                matrix.compose(
                    new THREE.Vector3((ax + bx) / 2 - cx, WALL_HEIGHT / 2, (ay + by) / 2 - cy),
                    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.atan2(by - ay, bx - ax)),
                    new THREE.Vector3(length, 1, 1),
                );
                walls.setMatrixAt(index, matrix);
            });
            group.add(walls);
        }

        // The building is long and narrow: the first frame is fitted to its
        // width, looking down at it from the south at about 40°.
        let dirty = true;
        const invalidate = () => { dirty = true; };
        controls.addEventListener("change", invalidate);
        let framed = false;
        const resize = () => {
            const { clientWidth, clientHeight } = container;
            invalidate();
            renderer.setSize(clientWidth, clientHeight);
            labelRenderer.setSize(clientWidth, clientHeight);
            camera.aspect = clientWidth / Math.max(clientHeight, 1);
            camera.updateProjectionMatrix();
            if (framed || !clientWidth) return;
            framed = true;
            const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
            const distance = (width / 2) / (Math.tan(halfFov) * camera.aspect) * 1.25;
            camera.position.set(0, controls.target.y + distance * 0.65, distance * 0.76);
        };
        resize();
        const observer = new ResizeObserver(resize);
        observer.observe(container);

        let frame = 0;
        const render = () => {
            renderer.render(scene, camera);
            labelRenderer.render(scene, camera);
            const tags = rooms.flatMap(({ tag, mesh }) => tag && mesh.parent?.visible && tag.style.display !== "none"
                ? [{ tag, bounds: tag.getBoundingClientRect(), priority: tag.hasAttribute("data-hovered") ? 3 :
                    tag.hasAttribute("data-selected") ? 2 : Number(tag.hasAttribute("data-match")) }] : []);
            const visible = visibleLabels(tags);
            for (const { tag, bounds } of tags) tag.style.visibility = visible.has(bounds) ? "visible" : "hidden";
        };
        const loop = () => {
            frame = requestAnimationFrame(loop);
            controls.update();
            if (dirty) {
                dirty = false;
                render();
            }
        };
        loop();

        const raycaster = new THREE.Raycaster();
        const pointer = new THREE.Vector2();
        const pick = (event: PointerEvent) => {
            const rect = renderer.domElement.getBoundingClientRect();
            pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
            raycaster.setFromCamera(pointer, camera);
            return pickMapRoom(raycaster, rooms);
        };

        sceneRef.current = { rooms, floorGroups, labels, controls, invalidate };

        // A single room can have several contours on the plan (e.g. 205).
        let hoveredKey: string | undefined;
        const setHovered = (key?: string) => {
            if (hoveredKey === key) return;
            for (const room of rooms) {
                if (room.key !== key && room.key !== hoveredKey) continue;
                const active = room.key === key;
                room.mesh.material.emissive.setHex(active ? COLOR.hover : 0x000000);
                room.tag?.toggleAttribute("data-hovered", active);
            }
            hoveredKey = key;
            invalidate();
        };

        const onMove = (event: PointerEvent) => {
            const room = pick(event);
            const tooltip = tooltipRef.current;
            renderer.domElement.style.cursor = room ? "pointer" : "grab";
            setHovered(room?.key);
            if (!tooltip) return;
            if (!room?.facility) {
                tooltip.style.display = "none";
                return;
            }
            const rect = container.getBoundingClientRect();
            tooltip.textContent = [room.facility.roomNumber, room.facility.name, `${room.floor} этаж`].filter(Boolean).join(" · ");
            tooltip.style.display = "block";
            const x = Math.min(event.clientX - rect.left + 12, container.clientWidth - tooltip.offsetWidth - 8);
            const y = Math.min(event.clientY - rect.top + 12, container.clientHeight - tooltip.offsetHeight - 8);
            tooltip.style.left = `${Math.max(8, x)}px`;
            tooltip.style.top = `${Math.max(8, y)}px`;
        };

        // A click is a press and release without dragging the camera.
        let down: { x: number; y: number } | undefined;
        const onDown = (event: PointerEvent) => (down = { x: event.clientX, y: event.clientY });
        const onUp = (event: PointerEvent) => {
            if (!down || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) return;
            const room = pick(event);
            onSelectRef.current(room?.facility?.id);
        };
        const onLeave = () => {
            setHovered();
            if (tooltipRef.current) tooltipRef.current.style.display = "none";
        };

        renderer.domElement.addEventListener("pointermove", onMove);
        renderer.domElement.addEventListener("pointerdown", onDown);
        renderer.domElement.addEventListener("pointerup", onUp);
        renderer.domElement.addEventListener("pointerleave", onLeave);
        renderer.domElement.addEventListener("pointercancel", onLeave);

        return () => {
            cancelAnimationFrame(frame);
            observer.disconnect();
            controls.removeEventListener("change", invalidate);
            controls.dispose();
            renderer.domElement.removeEventListener("pointermove", onMove);
            renderer.domElement.removeEventListener("pointerdown", onDown);
            renderer.domElement.removeEventListener("pointerup", onUp);
            renderer.domElement.removeEventListener("pointerleave", onLeave);
            renderer.domElement.removeEventListener("pointercancel", onLeave);
            scene.traverse((object) => {
                if (object instanceof THREE.Mesh) {
                    object.geometry.dispose();
                    (Array.isArray(object.material) ? object.material : [object.material]).forEach((material) => material.dispose());
                }
            });
            renderer.dispose();
            container.removeChild(renderer.domElement);
            container.removeChild(labelRenderer.domElement);
            sceneRef.current = undefined;
        };
    }, [facilities]);

    // One floor shown on its own sits at ground level and gets room numbers.
    useEffect(() => {
        const state = sceneRef.current;
        if (!state) return;
        const shown = floors.length ? floors : FLOORS.map((floor) => floor.floor);
        const sorted = [...shown].sort((a, b) => a - b);
        state.floorGroups.forEach((group, floor) => {
            group.visible = shown.includes(floor);
            group.position.y = floors.length ? sorted.indexOf(floor) * FLOOR_GAP : (floor - 1) * FLOOR_GAP;
        });
        state.invalidate();
        state.controls.target.y = ((sorted.length - 1) / 2) * FLOOR_GAP;
        state.labels.forEach((objects, floor) => objects.forEach((object) => (object.visible = shown.length === 1 && shown.includes(floor))));
    }, [floors, facilities]);

    useEffect(() => {
        const state = sceneRef.current;
        if (!state) return;
        for (const room of state.rooms) {
            const selected = room.facility && room.facility.id === selectedFacility;
            const match = room.facility && highlighted.has(room.key);
            const color = selected ? COLOR.selected : match ? COLOR.match : room.base;
            room.mesh.material.color.setHex(color);
            room.tag?.toggleAttribute("data-selected", !!selected);
            room.tag?.toggleAttribute("data-match", !!match);
        }
        state.invalidate();
    }, [highlighted, facilities, selectedFacility]);

    const [webgl] = useState(() => {
        try {
            return Boolean(document.createElement("canvas").getContext("webgl2"));
        } catch {
            return false;
        }
    });
    if (!webgl) {
        return <p className="text-sm text-muted-foreground">Браузер не поддерживает WebGL — макет показать нельзя.</p>;
    }

    return (
        <div className="min-w-0 self-start rounded-2xl border border-divider bg-card">
            <div ref={containerRef} className="relative isolate h-[60dvh] min-h-80 w-full overflow-hidden rounded-t-2xl bg-muted/50">
                <div
                    ref={tooltipRef}
                    className="pointer-events-none absolute z-10 hidden w-max max-w-[calc(100%-1rem)] rounded-xl border bg-popover px-3 py-2 text-sm wrap-anywhere text-popover-foreground shadow-floating"
                />
            </div>
            <div className="flex flex-wrap items-center gap-3 border-t border-divider p-3 text-sm text-muted-foreground">
                <LegendDot color={COLOR.match} label="Подходит под фильтр" />
                <LegendDot color={COLOR.selected} label="Выбрано" />
                <span>ЛКМ — вращать · колесо — масштаб · ПКМ — сдвиг</span>
            </div>
        </div>
    );
};

const LegendDot: FC<{ color: number; label: string }> = ({ color, label }) => (
    <span className="icon-inline gap-1.5">
        <span className="size-3 shrink-0 rounded-sm ring-1 ring-input" style={{ background: `#${color.toString(16).padStart(6, "0")}` }} />
        {label}
    </span>
);

export default InfrastructureModel;
