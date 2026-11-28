#!/usr/bin/env python3
"""
ModularXR Asset Forge — Parametric 14-part machined hardware, speaker & spatial sculpture .glb kit.
Emits watertight glTF 2.0 binary (.glb) assets with verified outward winding, split normals, and AO.
"""

from __future__ import annotations

import json
import math
import os
import struct
from typing import Dict, List, Tuple

OUT_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
    "packages",
    "xr-engine",
    "assets",
    "kit",
)


class MeshData:
    def __init__(self, name: str) -> None:
        self.name = name
        self.pos: List[float] = []
        self.norm: List[float] = []
        self.uv: List[float] = []
        self.col: List[float] = []
        self.idx: List[int] = []

    def add_vertex(
        self,
        p: Tuple[float, float, float],
        n: Tuple[float, float, float],
        uv: Tuple[float, float],
        ao: float = 1.0,
    ) -> int:
        i = len(self.pos) // 3
        self.pos.extend(p)
        ln = math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) or 1.0
        self.norm.extend((n[0] / ln, n[1] / ln, n[2] / ln))
        self.uv.extend(uv)
        self.col.extend((ao, ao, ao, 1.0))
        return i

    def add_tri_flat(
        self,
        a: Tuple[float, float, float],
        b: Tuple[float, float, float],
        c: Tuple[float, float, float],
        ao_a: float = 1.0,
        ao_b: float = 1.0,
        ao_c: float = 1.0,
    ) -> Tuple[float, float, float]:
        ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
        vx, vy, vz = c[0] - a[0], c[1] - a[1], c[2] - a[2]
        nx = uy * vz - uz * vy
        ny = uz * vx - ux * vz
        nz = ux * vy - uy * vx
        n = (nx, ny, nz)
        ia = self.add_vertex(a, n, (0.0, 0.0), ao_a)
        ib = self.add_vertex(b, n, (1.0, 0.0), ao_b)
        ic = self.add_vertex(c, n, (1.0, 1.0), ao_c)
        self.idx.extend((ia, ib, ic))
        return n

    def add_quad_flat(
        self,
        a: Tuple[float, float, float],
        b: Tuple[float, float, float],
        c: Tuple[float, float, float],
        d: Tuple[float, float, float],
        ao_a: float = 1.0,
        ao_b: float = 1.0,
        ao_c: float = 1.0,
        ao_d: float = 1.0,
    ) -> Tuple[float, float, float]:
        n = self.add_tri_flat(a, b, c, ao_a, ao_b, ao_c)
        self.add_tri_flat(a, c, d, ao_a, ao_c, ao_d)
        return n

    def translate(self, dx: float, dy: float, dz: float) -> "MeshData":
        for i in range(0, len(self.pos), 3):
            self.pos[i] += dx
            self.pos[i + 1] += dy
            self.pos[i + 2] += dz
        return self

    def merge(self, other: "MeshData") -> None:
        base = len(self.pos) // 3
        self.pos.extend(other.pos)
        self.norm.extend(other.norm)
        self.uv.extend(other.uv)
        self.col.extend(other.col)
        self.idx.extend([i + base for i in other.idx])

    def verify_winding_matches_normals(self) -> None:
        """Assert every non-degenerate triangle's CCW cross product aligns with vertex normals."""
        for t in range(0, len(self.idx), 3):
            i0, i1, i2 = self.idx[t], self.idx[t + 1], self.idx[t + 2]
            ax, ay, az = self.pos[i0 * 3 : i0 * 3 + 3]
            bx, by, bz = self.pos[i1 * 3 : i1 * 3 + 3]
            cx, cy, cz = self.pos[i2 * 3 : i2 * 3 + 3]
            ux, uy, uz = bx - ax, by - ay, bz - az
            vx, vy, vz = cx - ax, cy - ay, cz - az
            gx = uy * vz - uz * vy
            gy = uz * vx - ux * vz
            gz = ux * vy - uy * vx
            glen = math.sqrt(gx * gx + gy * gy + gz * gz)
            if glen < 1e-11:
                continue
            vnx = self.norm[i0 * 3] + self.norm[i1 * 3] + self.norm[i2 * 3]
            vny = self.norm[i0 * 3 + 1] + self.norm[i1 * 3 + 1] + self.norm[i2 * 3 + 1]
            vnz = self.norm[i0 * 3 + 2] + self.norm[i1 * 3 + 2] + self.norm[i2 * 3 + 2]
            dot = gx * vnx + gy * vny + gz * vnz
            if dot <= 0.0:
                raise AssertionError(
                    f"Mesh '{self.name}' triangle {t // 3} has inverted winding (dot={dot})"
                )


def add_chamfered_box(
    m: MeshData,
    w: float,
    h: float,
    d: float,
    bevel: float,
    ox: float = 0.0,
    oy: float = 0.0,
    oz: float = 0.0,
    ao_back: float = 0.68,
) -> None:
    """Emit a watertight 45-degree chamfered prism with verified outward face normals."""
    start_tri = len(m.idx)
    hw, hh, hd = w * 0.5, h * 0.5, d * 0.5
    b = min(bevel, hw * 0.35, hh * 0.35, hd * 0.45)

    rings = [
        (-hd, hw - b, hh - b, ao_back),
        (-hd + b, hw, hh, 0.88),
        (hd - b, hw, hh, 0.96),
        (hd, hw - b, hh - b, 1.0),
    ]

    # Clockwise around XY when viewed from +Z
    def oct_pts(z: float, rx: float, ry: float) -> List[Tuple[float, float, float]]:
        return [
            (ox - rx, oy + ry - b, oz + z),
            (ox - rx + b, oy + ry, oz + z),
            (ox + rx - b, oy + ry, oz + z),
            (ox + rx, oy + ry - b, oz + z),
            (ox + rx, oy - ry + b, oz + z),
            (ox + rx - b, oy - ry, oz + z),
            (ox - rx + b, oy - ry, oz + z),
            (ox - rx, oy - ry + b, oz + z),
        ]

    # Front (+Z): reverse CW oct_pts -> CCW outward (+Z)
    front = oct_pts(rings[3][0], rings[3][1], rings[3][2])
    fc = (ox, oy, oz + rings[3][0])
    for i in range(8):
        m.add_tri_flat(fc, front[(i + 1) % 8], front[i], 1.0, 1.0, 1.0)

    # Back (-Z): CW from +Z == CCW from -Z -> outward (-Z)
    back = oct_pts(rings[0][0], rings[0][1], rings[0][2])
    bc = (ox, oy, oz + rings[0][0])
    for i in range(8):
        m.add_tri_flat(bc, back[i], back[(i + 1) % 8], ao_back, ao_back, ao_back)

    # Side walls & chamfers: (r0[i], r1[i], r1[ni], r0[ni]) points strictly outward!
    ring_pts = [oct_pts(r[0], r[1], r[2]) for r in rings]
    for ri in range(len(rings) - 1):
        r0 = ring_pts[ri]
        r1 = ring_pts[ri + 1]
        a0, a1 = rings[ri][3], rings[ri + 1][3]
        for i in range(8):
            ni = (i + 1) % 8
            m.add_quad_flat(r0[i], r1[i], r1[ni], r0[ni], a0, a1, a1, a0)

    # Convex outward normal assertion relative to box center (ox, oy, oz)
    for t in range(start_tri, len(m.idx), 3):
        i0, i1, i2 = m.idx[t], m.idx[t + 1], m.idx[t + 2]
        mx_c = (m.pos[i0 * 3] + m.pos[i1 * 3] + m.pos[i2 * 3]) / 3.0 - ox
        my_c = (m.pos[i0 * 3 + 1] + m.pos[i1 * 3 + 1] + m.pos[i2 * 3 + 1]) / 3.0 - oy
        mz_c = (m.pos[i0 * 3 + 2] + m.pos[i1 * 3 + 2] + m.pos[i2 * 3 + 2]) / 3.0 - oz
        nx, ny, nz = m.norm[i0 * 3 : i0 * 3 + 3]
        if mx_c * nx + my_c * ny + mz_c * nz <= 0.0:
            raise AssertionError(f"add_chamfered_box in '{m.name}' emitted inward face!")


def add_slotted_faceplate_3u(
    m: MeshData,
    w: float,
    h: float,
    d: float,
    slot_y: float,
    slot_w: float,
    slot_h: float,
) -> None:
    """
    Build a 3U module faceplate section with a TRUE through-cut fader slot (open empty hole
    from +d/2 all the way through -d/2, with inward-facing slot walls and flush front surface).
    Composed of 4 exact non-overlapping watertight prisms sharing the z = +d/2 front plane.
    """
    hw = w * 0.5
    hh = h * 0.5
    shw = slot_w * 0.5
    y_bot = slot_y - slot_h * 0.5
    y_top = slot_y + slot_h * 0.5
    bev = 0.0012

    # Left full-height column: [-hw, -shw]
    lw = hw - shw
    add_chamfered_box(m, lw, h, d, bev, -shw - lw * 0.5, 0.0, 0.0)
    # Right full-height column: [+shw, +hw]
    add_chamfered_box(m, lw, h, d, bev, shw + lw * 0.5, 0.0, 0.0)
    # Top bridge above slot: [-shw, +shw] x [y_top, +hh]
    th = hh - y_top
    add_chamfered_box(m, slot_w, th, d, 0.0006, 0.0, y_top + th * 0.5, 0.0)
    # Bottom bridge below slot: [-shw, +shw] x [-hh, y_bot]
    bh = y_bot - (-hh)
    add_chamfered_box(m, slot_w, bh, d, 0.0006, 0.0, -hh + bh * 0.5, 0.0)


def add_concave_fader_cap(
    m: MeshData,
    w: float,
    h: float,
    z_base: float,
    z_rim: float,
    scoop_depth: float,
) -> None:
    """
    Sculpted Eurorack fader cap with smooth concave finger scoop across Y and closed X end walls.
    Matches hardware fader caps (raised upper/lower lips with curved center finger trough).
    """
    hw = w * 0.5
    hh = h * 0.5
    ny_segs = 10
    prof: List[Tuple[float, float]] = []
    # Trace closed CCW cross-section in (y, z) viewed from +X:
    # Bottom-back -> bottom-front -> concave front scoop up to top-front -> top-back
    prof.append((-hh, z_base))
    for i in range(ny_segs + 1):
        u = i / ny_segs  # 0 at -hh, 1 at +hh
        y = -hh + u * h
        scoop = math.sin(u * math.pi) * scoop_depth
        z = z_rim - scoop
        prof.append((y, z))
    prof.append((hh, z_base))

    n_pts = len(prof)
    # Extrude from x = -hw to x = +hw
    for i in range(n_pts):
        y0, z0 = prof[i]
        y1, z1 = prof[(i + 1) % n_pts]
        # Along +X, prof goes (-hh, z_base) -> (-hh, z_rim) (+Z) -> (+hh, z_rim) (+Y) -> (+hh, z_base) (-Z) -> (-hh, z_base) (-Y)
        # Let's check outward normal of (p_left_0, p_right_0, p_right_1, p_left_1):
        # u = (+w, 0, 0); v = (+w, dy, dz) -> u x v = (0, -w*dz, +w*dy)
        # At front scoop: dy > 0, dz ~ 0 -> (0, 0, +w*dy) = +Z OUTWARD!
        # At top wall: dy = 0, dz < 0 -> (0, +w*|dz|, 0) = +Y OUTWARD!
        # At back wall: dy < 0, dz = 0 -> (0, 0, -w*|dy|) = -Z OUTWARD!
        # At bottom wall: dy = 0, dz > 0 -> (0, -w*dz, 0) = -Y OUTWARD!
        ao = 0.72 if (i == n_pts - 1) else 0.98
        m.add_quad_flat(
            (-hw, y0, z0),
            (hw, y0, z0),
            (hw, y1, z1),
            (-hw, y1, z1),
            ao,
            ao,
            ao,
            ao,
        )

    # Close +X and -X end caps using triangle fan from centroid
    cy = 0.0
    cz = (z_base + z_rim - scoop_depth * 0.5) * 0.5
    for i in range(n_pts):
        y0, z0 = prof[i]
        y1, z1 = prof[(i + 1) % n_pts]
        # +X cap: u = (0, y0-cy, z0-cz), v = (0, y1-cy, z1-cz); for +X we need uy*vz - uz*vy > 0
        # Since prof goes +Z then +Y (CW in YZ), (y1-cy, z1-cz) x (y0-cy, z0-cz) gives +X!
        m.add_tri_flat((hw, cy, cz), (hw, y1, z1), (hw, y0, z0), 0.94, 0.94, 0.94)
        m.add_tri_flat((-hw, cy, cz), (-hw, y0, z0), (-hw, y1, z1), 0.94, 0.94, 0.94)


def add_lathe_z(
    m: MeshData,
    profile: List[Tuple[float, float, float]],
    segs: int,
    flutes: int = 0,
    flute_amp: float = 0.0,
    flute_z_range: Tuple[float, float] = (-999.0, 999.0),
) -> None:
    """
    Revolve profile [(z, radius, ao), ...] around +Z with hard-split segment analytical normals.
    Geometric normal of (row0[s], row0[s+1], row1[s+1]) is proportional to (dz*ca, dz*sa, -dr):
      - dz > 0: outward radial wall
      - dz < 0: inward radial cup/bore wall
      - dr < 0: +Z front-facing cap/cone
      - dr > 0: -Z back-facing cap/bottom
    """
    def fluted_radius(r: float, z: float, ang: float) -> float:
        if flutes > 0 and flute_z_range[0] <= z <= flute_z_range[1] and r > 1e-5:
            scallop = abs(math.cos(ang * flutes * 0.5)) ** 1.35
            return r * (1.0 - flute_amp * (1.0 - scallop))
        return r

    for ri in range(len(profile) - 1):
        z0, r0, ao0 = profile[ri]
        z1, r1, ao1 = profile[ri + 1]
        dz = z1 - z0
        dr = r1 - r0
        seg_len = math.hypot(dz, dr)
        if seg_len < 1e-8:
            continue

        is_flat_cap = abs(dz) < 1e-6
        nr = dz / seg_len
        nz = -dr / seg_len
        use_flutes = (
            flutes > 0
            and not is_flat_cap
            and (flute_z_range[0] <= z0 <= flute_z_range[1] or flute_z_range[0] <= z1 <= flute_z_range[1])
        )

        if use_flutes:
            for s in range(segs):
                a0 = (s / segs) * math.pi * 2.0
                a1 = ((s + 1) / segs) * math.pi * 2.0
                rr0a = fluted_radius(r0, z0, a0)
                rr0b = fluted_radius(r0, z0, a1)
                rr1a = fluted_radius(r1, z1, a0)
                rr1b = fluted_radius(r1, z1, a1)
                p00 = (math.cos(a0) * rr0a, math.sin(a0) * rr0a, z0)
                p01 = (math.cos(a1) * rr0b, math.sin(a1) * rr0b, z0)
                p11 = (math.cos(a1) * rr1b, math.sin(a1) * rr1b, z1)
                p10 = (math.cos(a0) * rr1a, math.sin(a0) * rr1a, z1)
                m.add_quad_flat(p00, p01, p11, p10, ao0, ao1, ao1, ao0)
            continue

        row0: List[int] = []
        row1: List[int] = []
        for s in range(segs + 1):
            u = s / segs
            ang = u * math.pi * 2.0
            ca, sa = math.cos(ang), math.sin(ang)
            if is_flat_cap:
                n = (0.0, 0.0, 1.0 if dr < 0.0 else -1.0)
            else:
                n = (nr * ca, nr * sa, nz)
            row0.append(m.add_vertex((ca * r0, sa * r0, z0), n, (u, 0.0), ao0))
            row1.append(m.add_vertex((ca * r1, sa * r1, z1), n, (u, 1.0), ao1))

        for s in range(segs):
            a = row0[s]
            b = row0[s + 1]
            c = row1[s + 1]
            d = row1[s]
            if r0 > 1e-7:
                m.idx.extend((a, b, c))
            if r1 > 1e-7:
                m.idx.extend((a, c, d))


def add_beveled_torus(
    m: MeshData,
    major_r: float,
    tube_w: float,
    tube_h: float,
    segs: int = 48,
    bevel: float = 0.0018,
) -> None:
    hw, hh = tube_w * 0.5, tube_h * 0.5
    b = min(bevel, hw * 0.4, hh * 0.4)
    sec = [
        (-hw + b, -hh),
        (hw - b, -hh),
        (hw, -hh + b),
        (hw, hh - b),
        (hw - b, hh),
        (-hw + b, hh),
        (-hw, hh - b),
        (-hw, -hh + b),
    ]
    rings: List[List[Tuple[float, float, float]]] = []
    for i in range(segs):
        ang = (i / segs) * math.pi * 2.0
        ca, sa = math.cos(ang), math.sin(ang)
        rings.append([((major_r + dr) * ca, (major_r + dr) * sa, dz) for (dr, dz) in sec])

    for i in range(segs):
        r0 = rings[i]
        r1 = rings[(i + 1) % segs]
        for j in range(len(sec)):
            nj = (j + 1) % len(sec)
            m.add_quad_flat(r0[j], r1[j], r1[nj], r0[nj], 0.92, 0.92, 1.0, 1.0)


def add_uv_sphere(m: MeshData, radius: float, seg_u: int = 44, seg_v: int = 28) -> None:
    grid: List[List[int]] = []
    for iv in range(seg_v + 1):
        v = iv / seg_v
        phi = v * math.pi
        sp, cp = math.sin(phi), math.cos(phi)
        row: List[int] = []
        for iu in range(seg_u + 1):
            u = iu / seg_u
            theta = u * math.pi * 2.0
            ct, st = math.cos(theta), math.sin(theta)
            nx, ny, nz = sp * ct, cp, sp * st
            row.append(
                m.add_vertex((nx * radius, ny * radius, nz * radius), (nx, ny, nz), (u, v), 1.0)
            )
        grid.append(row)
    for iv in range(seg_v):
        for iu in range(seg_u):
            a = grid[iv][iu]
            b = grid[iv + 1][iu]
            c = grid[iv + 1][iu + 1]
            d = grid[iv][iu + 1]
            # Outward CCW winding matching (sp*ct, cp, sp*st)
            if iv > 0:
                m.idx.extend((a, d, c))
            if iv < seg_v - 1:
                m.idx.extend((a, c, b))


def add_curved_arch_beam(
    m: MeshData,
    span_x: float,
    arch_h: float,
    y_offset: float,
    thickness_y: float,
    depth_z: float,
    segs: int = 24,
) -> None:
    """Watertight 3D curved arch beam with all 4 longitudinal faces + 2 end caps facing outward."""
    hty = thickness_y * 0.5
    hdz = depth_z * 0.5
    rings: List[List[Tuple[float, float, float]]] = []
    for i in range(segs + 1):
        u = i / segs
        x = (u - 0.5) * span_x
        yc = math.sin(u * math.pi) * arch_h + y_offset
        # 4 corners at cross-section x: [top-front, top-back, bot-back, bot-front]
        rings.append(
            [
                (x, yc + hty, hdz),
                (x, yc + hty, -hdz),
                (x, yc - hty, -hdz),
                (x, yc - hty, hdz),
            ]
        )

    for i in range(segs):
        r0 = rings[i]
        r1 = rings[i + 1]
        # Top (+Y): r0[0](+z) -> r1[0](+x,+z) -> r1[1](+x,-z) -> r0[1](-z): (+x,0,0)x(+x,0,-z) = (0,+xz,0) +Y!
        m.add_quad_flat(r0[0], r1[0], r1[1], r0[1], 1.0, 1.0, 0.95, 0.95)
        # Back (-Z): r0[1](+y) -> r1[1](+x,+y) -> r1[2](+x,-y) -> r0[2](-y): (+x,0,0)x(+x,-y,0) = (0,0,-xy) -Z!
        m.add_quad_flat(r0[1], r1[1], r1[2], r0[2], 0.85, 0.85, 0.78, 0.78)
        # Bottom (-Y): r0[2](-z) -> r1[2](+x,-z) -> r1[3](+x,+z) -> r0[3](+z): (+x,0,0)x(+x,0,+z) = (0,-xz,0) -Y!
        m.add_quad_flat(r0[2], r1[2], r1[3], r0[3], 0.72, 0.72, 0.78, 0.78)
        # Front (+Z): r0[3](-y) -> r1[3](+x,-y) -> r1[0](+x,+y) -> r0[0](+y): (+x,0,0)x(+x,+y,0) = (0,0,+xy) +Z!
        m.add_quad_flat(r0[3], r1[3], r1[0], r0[0], 0.92, 0.92, 1.0, 1.0)

    # Left cap (-X at rings[0]) & Right cap (+X at rings[segs])
    L = rings[0]
    m.add_quad_flat(L[0], L[1], L[2], L[3], 0.85, 0.85, 0.85, 0.85)
    R = rings[segs]
    m.add_quad_flat(R[1], R[0], R[3], R[2], 0.85, 0.85, 0.85, 0.85)


def write_glb(path: str, meshes: List[MeshData]) -> None:
    for m in meshes:
        m.verify_winding_matches_normals()

    os.makedirs(os.path.dirname(path), exist_ok=True)
    bin_chunks: List[bytes] = []
    buffer_views: List[Dict] = []
    accessors: List[Dict] = []
    gltf_meshes: List[Dict] = []
    gltf_nodes: List[Dict] = []
    offset = 0

    def push_view(data: bytes, target: int) -> int:
        nonlocal offset
        pad = (4 - (len(data) % 4)) % 4
        padded = data + (b"\x00" * pad)
        bv_idx = len(buffer_views)
        buffer_views.append(
            {
                "buffer": 0,
                "byteOffset": offset,
                "byteLength": len(data),
                "target": target,
            }
        )
        bin_chunks.append(padded)
        offset += len(padded)
        return bv_idx

    for mi, m in enumerate(meshes):
        count_v = len(m.pos) // 3
        xs = m.pos[0::3]
        ys = m.pos[1::3]
        zs = m.pos[2::3]

        bv_pos = push_view(struct.pack(f"<{len(m.pos)}f", *m.pos), 34962)
        acc_pos = len(accessors)
        accessors.append(
            {
                "bufferView": bv_pos,
                "componentType": 5126,
                "count": count_v,
                "type": "VEC3",
                "min": [min(xs), min(ys), min(zs)],
                "max": [max(xs), max(ys), max(zs)],
            }
        )

        bv_norm = push_view(struct.pack(f"<{len(m.norm)}f", *m.norm), 34962)
        acc_norm = len(accessors)
        accessors.append(
            {"bufferView": bv_norm, "componentType": 5126, "count": count_v, "type": "VEC3"}
        )

        bv_uv = push_view(struct.pack(f"<{len(m.uv)}f", *m.uv), 34962)
        acc_uv = len(accessors)
        accessors.append(
            {"bufferView": bv_uv, "componentType": 5126, "count": count_v, "type": "VEC2"}
        )

        bv_col = push_view(struct.pack(f"<{len(m.col)}f", *m.col), 34962)
        acc_col = len(accessors)
        accessors.append(
            {"bufferView": bv_col, "componentType": 5126, "count": count_v, "type": "VEC4"}
        )

        bv_idx = push_view(struct.pack(f"<{len(m.idx)}I", *m.idx), 34963)
        acc_idx = len(accessors)
        accessors.append(
            {
                "bufferView": bv_idx,
                "componentType": 5125,
                "count": len(m.idx),
                "type": "SCALAR",
            }
        )

        gltf_meshes.append(
            {
                "name": m.name,
                "primitives": [
                    {
                        "attributes": {
                            "POSITION": acc_pos,
                            "NORMAL": acc_norm,
                            "TEXCOORD_0": acc_uv,
                            "COLOR_0": acc_col,
                        },
                        "indices": acc_idx,
                    }
                ],
            }
        )
        gltf_nodes.append({"name": m.name, "mesh": mi})

    doc = {
        "asset": {"version": "2.0", "generator": "ModularXR Asset Forge v3"},
        "scene": 0,
        "scenes": [{"nodes": list(range(len(gltf_nodes)))}],
        "nodes": gltf_nodes,
        "meshes": gltf_meshes,
        "bufferViews": buffer_views,
        "accessors": accessors,
        "buffers": [{"byteLength": offset}],
    }

    json_bytes = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    json_pad = (4 - (len(json_bytes) % 4)) % 4
    json_chunk = json_bytes + (b" " * json_pad)
    bin_data = b"".join(bin_chunks)

    total_len = 12 + 8 + len(json_chunk) + 8 + len(bin_data)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total_len))
        f.write(struct.pack("<II", len(json_chunk), 0x4E4F534A))
        f.write(json_chunk)
        f.write(struct.pack("<II", len(bin_data), 0x004E4942))
        f.write(bin_data)


def generate_all() -> List[str]:
    emitted: List[str] = []

    # 1. 01_case_7u_ribbed.glb — Normalized 1.0m-span interior boat + heatsink ribs + rails
    boat = MeshData("boat_body")
    add_chamfered_box(boat, 1.0, 0.236, 0.088, 0.006, 0.0, 0.0, -0.048)
    for rx in range(-5, 6):
        add_chamfered_box(boat, 0.014, 0.21, 0.016, 0.003, rx * 0.082, 0.0, -0.094)
    rails = MeshData("rails")
    add_chamfered_box(rails, 1.0, 0.009, 0.009, 0.002, 0.0, 0.114, -0.004)
    add_chamfered_box(rails, 1.0, 0.009, 0.009, 0.002, 0.0, -0.114, -0.004)
    p = os.path.join(OUT_DIR, "01_case_7u_ribbed.glb")
    write_glb(p, [boat, rails])
    emitted.append(p)

    # 2. 02_panel_solid_chamfer.glb — Unit 1.0m x 0.225m x 0.008m chamfered faceplate
    panel = MeshData("panel")
    add_chamfered_box(panel, 1.0, 0.225, 0.008, 0.0018)
    p = os.path.join(OUT_DIR, "02_panel_solid_chamfer.glb")
    write_glb(p, [panel])
    emitted.append(p)

    # 3. 03_panel_slotted_fader.glb — Full-height 3U (0.038m wide x 0.225m tall x 0.008m thick)
    #    faceplate section with a TRUE open through-slot (6.4mm x 76mm centered at y=+0.026)
    #    going into a deep recessed shadow cavity behind the panel (z = -0.015..-0.004)
    #    plus recessed inner slot-wall light pipes (ZERO raised bezel on top of panel!)
    slot_plate = MeshData("slotted_plate")
    add_slotted_faceplate_3u(
        slot_plate,
        w=0.038,
        h=0.225,
        d=0.008,
        slot_y=0.026,
        slot_w=0.0064,
        slot_h=0.076,
    )

    cavity = MeshData("cavity_well")
    # Back floor + side/top/bottom walls of deep recessed pocket behind z = -0.004
    add_chamfered_box(cavity, 0.018, 0.084, 0.003, 0.0005, 0.0, 0.026, -0.0155, 0.28)
    add_chamfered_box(cavity, 0.003, 0.084, 0.011, 0.0005, -0.0075, 0.026, -0.0095, 0.35)
    add_chamfered_box(cavity, 0.003, 0.084, 0.011, 0.0005, 0.0075, 0.026, -0.0095, 0.35)
    add_chamfered_box(cavity, 0.018, 0.003, 0.011, 0.0005, 0.0, 0.0665, -0.0095, 0.35)
    add_chamfered_box(cavity, 0.018, 0.003, 0.011, 0.0005, 0.0, -0.0145, -0.0095, 0.35)

    led_rails = MeshData("led_rails")
    # Recessed inside the slot walls (z = +0.0005, 3.5mm below front face z = +0.004!)
    add_chamfered_box(led_rails, 0.0009, 0.073, 0.0020, 0.0002, -0.0026, 0.026, 0.0008)
    add_chamfered_box(led_rails, 0.0009, 0.073, 0.0020, 0.0002, 0.0026, 0.026, 0.0008)
    p = os.path.join(OUT_DIR, "03_panel_slotted_fader.glb")
    write_glb(p, [slot_plate, cavity, led_rails])
    emitted.append(p)

    # 4 & 5. Knobs & Dials with ZERO coplanar Z-fighting:
    #   chamfer_rim steps DOWN 1.0mm into a recessed cup; dial_cap sits strictly inside the cup;
    #   pointer sits cleanly proud above dial_cap without touching chamfer_rim.
    def build_knob_kit(radius: float, height: float, flutes: int, amp: float) -> List[MeshData]:
        prefix = "dial" if flutes == 10 else "knob"
        shaft = MeshData("pot_shaft")
        add_lathe_z(
            shaft,
            [(0.0, 0.0, 0.5), (0.0, 0.0040, 0.55), (0.0055, 0.0040, 0.85)],
            16,
        )
        body = MeshData(f"{prefix}_body")
        top_r = radius * 0.82
        rim_base_z = height - 0.0028
        add_lathe_z(
            body,
            [
                (0.0018, 0.0, 0.65),
                (0.0018, radius, 0.72),
                (0.0046, radius, 0.86),
                (rim_base_z, top_r, 0.96),
            ],
            56 if flutes == 10 else 64,
            flutes,
            amp,
            (0.0040, rim_base_z),
        )

        rim = MeshData("chamfer_rim")
        cap_outer_r = top_r * 0.84
        cup_inner_r = cap_outer_r * 0.86
        cup_floor_z = height - 0.0011
        add_lathe_z(
            rim,
            [
                (rim_base_z, top_r, 0.96),          # Outer bevel base
                (height, cap_outer_r, 1.0),         # Top outer edge of silver rim
                (height, cup_inner_r, 1.0),         # Top inner lip of silver rim (+Z flat)
                (cup_floor_z, cup_inner_r * 0.98, 0.88),  # Step down into recessed cap cup
            ],
            44,
        )

        cap = MeshData(f"{prefix}_cap")
        # Sits cleanly at cup_floor_z (1.1mm below rim top) with radius < cup_inner_r -> ZERO Z-fighting!
        cap_disk_r = cup_inner_r * 0.975
        add_lathe_z(
            cap,
            [
                (cup_floor_z, cap_disk_r, 0.98),
                (cup_floor_z, 0.0, 1.0),
            ],
            40,
        )

        ptr = MeshData("pointer")
        ptr_len = cap_disk_r * 0.64
        # Bottom of pointer is at cup_floor_z + 0.0002 (strictly above cap!), top at height + 0.0005
        add_chamfered_box(
            ptr,
            0.0026,
            ptr_len,
            0.0015,
            0.00035,
            0.0,
            cap_disk_r * 0.42,
            cup_floor_z + 0.00095,
        )

        ao = MeshData("ao_skirt")
        add_lathe_z(
            ao,
            [(0.0004, radius * 1.08, 0.45), (0.0014, radius * 0.98, 0.65)],
            32,
        )

        # NEON PREVIEW skin silhouette: tall knurled cylinder + flared colored base collar + bold radial pointer
        neon_body = MeshData("neon_body")
        nb_r = radius * 0.90
        nb_h = height * 1.08
        add_lathe_z(
            neon_body,
            [
                (0.0042, 0.0, 0.65),
                (0.0042, nb_r, 0.78),
                (nb_h - 0.0022, nb_r * 0.94, 0.96),
                (nb_h, nb_r * 0.84, 1.0),
            ],
            56,
            36,
            0.032,
            (0.0052, nb_h - 0.0024),
        )
        neon_cap = MeshData("neon_cap")
        add_lathe_z(
            neon_cap,
            [
                (nb_h, nb_r * 0.84, 0.98),
                (nb_h, 0.0, 1.0),
            ],
            36,
        )
        neon_ptr = MeshData("neon_pointer")
        add_chamfered_box(
            neon_ptr,
            0.0034,
            nb_r * 0.78,
            0.0022,
            0.00045,
            0.0,
            nb_r * 0.44,
            nb_h + 0.0007,
        )
        neon_skirt = MeshData("neon_skirt")
        add_lathe_z(
            neon_skirt,
            [
                (0.0005, radius * 1.18, 0.75),
                (0.0028, radius * 1.15, 0.92),
                (0.0056, nb_r * 1.02, 1.0),
                (0.0056, nb_r * 0.86, 0.92),
            ],
            40,
        )

        # PASTEL CERAMIC skin silhouette: smooth flute-free rounded pill dome + clean low collar + recessed dot/bar
        pastel_body = MeshData("pastel_body")
        pb_r = radius * 0.94
        pb_h = height * 0.92
        add_lathe_z(
            pastel_body,
            [
                (0.0020, 0.0, 0.70),
                (0.0020, pb_r, 0.84),
                (pb_h - 0.0052, pb_r * 0.98, 0.95),
                (pb_h - 0.0022, pb_r * 0.90, 0.99),
                (pb_h - 0.0006, pb_r * 0.76, 1.0),
                (pb_h, pb_r * 0.62, 1.0),
                (pb_h, 0.0, 1.0),
            ],
            44,
        )
        pastel_ptr = MeshData("pastel_pointer")
        add_chamfered_box(
            pastel_ptr,
            0.0032,
            pb_r * 0.56,
            0.0014,
            0.0005,
            0.0,
            pb_r * 0.36,
            pb_h + 0.0004,
        )
        pastel_skirt = MeshData("pastel_skirt")
        add_lathe_z(
            pastel_skirt,
            [
                (0.0004, radius * 1.09, 0.72),
                (0.0026, radius * 1.02, 0.95),
                (0.0026, pb_r * 0.90, 0.88),
            ],
            36,
        )

        return [
            shaft, body, rim, cap, ptr, ao,
            neon_body, neon_cap, neon_ptr, neon_skirt,
            pastel_body, pastel_ptr, pastel_skirt,
        ]

    p = os.path.join(OUT_DIR, "04_dial_scalloped_10flute.glb")
    write_glb(p, build_knob_kit(0.0225, 0.023, 10, 0.12))
    emitted.append(p)

    p = os.path.join(OUT_DIR, "05_knob_knurled_pot.glb")
    write_glb(p, build_knob_kit(0.0160, 0.0195, 32, 0.05))
    emitted.append(p)

    # 6. 06_fader_tbar_tang.glb — Recessed carriage + thin steel tang through empty slot + sculpted concave cap
    carriage = MeshData("carriage")
    add_chamfered_box(carriage, 0.008, 0.014, 0.005, 0.0008, 0.0, 0.0, -0.009)
    tang = MeshData("steel_tang")
    add_chamfered_box(tang, 0.0018, 0.0070, 0.019, 0.0003, 0.0, 0.0, 0.0005)
    tbar = MeshData("tbar_cap")
    add_concave_fader_cap(tbar, w=0.019, h=0.0135, z_base=0.0075, z_rim=0.0175, scoop_depth=0.0036)
    line = MeshData("center_line")
    add_chamfered_box(line, 0.0155, 0.0018, 0.0018, 0.0003, 0.0, 0.0, 0.0144)
    p = os.path.join(OUT_DIR, "06_fader_tbar_tang.glb")
    write_glb(p, [carriage, tang, tbar, line])
    emitted.append(p)

    # 7. 07_led_chiclet_bezel.glb
    well = MeshData("bezel_well")
    add_chamfered_box(well, 0.017, 0.017, 0.0035, 0.0007, 0.0, 0.0, 0.0018, 0.5)
    chiclet = MeshData("frosted_cap")
    add_chamfered_box(chiclet, 0.013, 0.013, 0.007, 0.0018, 0.0, 0.0, 0.0045, 0.92)
    p = os.path.join(OUT_DIR, "07_led_chiclet_bezel.glb")
    write_glb(p, [well, chiclet])
    emitted.append(p)

    # 8. 08_vu_bezel_12seg.glb
    vu_bez = MeshData("vu_bezel")
    add_chamfered_box(vu_bez, 0.044, 0.124, 0.005, 0.0015, 0.0, 0.0, 0.002)
    vu_seg = MeshData("vu_seg")
    add_chamfered_box(vu_seg, 0.012, 0.0062, 0.0025, 0.0005, 0.0, 0.0, 0.004)
    p = os.path.join(OUT_DIR, "08_vu_bezel_12seg.glb")
    write_glb(p, [vu_bez, vu_seg])
    emitted.append(p)

    # 9. 09_jack_hex_thonkiconn.glb — True hollow open 3.5mm socket with beveled funnel mouth,
    #    deep cylindrical inner tunnel, and recessed internal bore SMD LED lens (bore_led)
    nut = MeshData("hex_nut")
    add_lathe_z(
        nut,
        [
            (0.0002, 0.0052, 0.65),
            (0.0002, 0.0096, 0.72),
            (0.0036, 0.0096, 0.92),
            (0.0050, 0.0076, 1.0),
        ],
        6,
    )
    collar = MeshData("collar")
    add_lathe_z(
        collar,
        [
            (0.0036, 0.0076, 0.85),
            (0.0086, 0.0070, 1.0),
            (0.0094, 0.0062, 1.0),    # Outer top chamfer
            (0.0094, 0.0046, 0.98),   # Flat top annular lip (+Z)
            (0.0080, 0.0036, 0.82),   # 45-deg inward metallic funnel bevel into open hole!
        ],
        28,
    )
    bore = MeshData("hollow_bore")
    # Cylindrical inner sleeve wall plunging from z=0.0080 down to z=0.0010 (dz < 0 => inward radial normal!)
    add_lathe_z(
        bore,
        [
            (0.0080, 0.0036, 0.68),
            (0.0052, 0.0035, 0.35),
            (0.0044, 0.0032, 0.45),   # Subtle internal spring contact ridge
            (0.0036, 0.0035, 0.20),
            (0.0010, 0.0035, 0.06),
        ],
        24,
    )
    bore_led = MeshData("bore_led")
    # Recessed internal SMD LED diffuser seated deep at the bottom of the socket bore (z = 0.0008..0.0020)
    add_lathe_z(
        bore_led,
        [
            (0.0020, 0.0035, 0.15),
            (0.0008, 0.0022, 0.08),
            (0.0011, 0.0, 0.08),
        ],
        20,
    )
    screw = MeshData("m3_screw")
    add_lathe_z(
        screw,
        [(0.0, 0.0, 0.6), (0.0, 0.0038, 0.7), (0.0024, 0.0036, 0.95), (0.0028, 0.0018, 1.0), (0.0028, 0.0, 1.0)],
        14,
    )
    p = os.path.join(OUT_DIR, "09_jack_hex_thonkiconn.glb")
    write_glb(p, [nut, collar, bore, bore_led, screw])
    emitted.append(p)

    # 10. 10_plug_dome_boot.glb — Watertight machined barrel + rounded dome strain-relief boot
    barrel = MeshData("dome_barrel")
    add_lathe_z(
        barrel,
        [
            (-0.004, 0.0, 0.6),
            (-0.004, 0.0032, 0.7),
            (0.000, 0.0056, 0.85),
            (0.011, 0.0058, 0.96),
            (0.0135, 0.0050, 1.0),
            (0.0135, 0.0, 0.95),
        ],
        24,
        24,
        0.035,
        (0.002, 0.011),
    )
    boot = MeshData("strain_boot")
    add_lathe_z(
        boot,
        [
            (0.0130, 0.0, 0.8),
            (0.0130, 0.0050, 0.88),
            (0.0165, 0.0047, 0.96),
            (0.0205, 0.0040, 1.0),
            (0.0235, 0.0032, 0.98),
            (0.0246, 0.0028, 0.95),
            (0.0250, 0.0, 0.92),
        ],
        24,
    )
    # NEON PREVIEW thick-cable plug (matched to 7.2mm cable radius)
    neon_barrel = MeshData("neon_barrel")
    add_lathe_z(
        neon_barrel,
        [
            (-0.004, 0.0, 0.6),
            (-0.004, 0.0036, 0.7),
            (0.000, 0.0072, 0.85),
            (0.018, 0.0076, 0.96),
            (0.022, 0.0068, 1.0),
            (0.022, 0.0, 0.95),
        ],
        28,
        28,
        0.04,
        (0.002, 0.018),
    )
    neon_boot = MeshData("neon_boot")
    add_lathe_z(
        neon_boot,
        [
            (0.0215, 0.0, 0.82),
            (0.0215, 0.0086, 0.90),
            (0.0265, 0.0088, 0.98),
            (0.0320, 0.0081, 1.0),
            (0.0355, 0.0074, 0.96),
            (0.0365, 0.0, 0.92),
        ],
        28,
    )

    # PASTEL CERAMIC smooth capsule plug (matched to 3.8mm cable radius)
    pastel_barrel = MeshData("pastel_barrel")
    add_lathe_z(
        pastel_barrel,
        [
            (-0.004, 0.0, 0.65),
            (-0.004, 0.0032, 0.75),
            (0.000, 0.0060, 0.88),
            (0.012, 0.0062, 0.98),
            (0.015, 0.0054, 1.0),
            (0.015, 0.0, 0.95),
        ],
        28,
    )
    pastel_boot = MeshData("pastel_boot")
    add_lathe_z(
        pastel_boot,
        [
            (0.0145, 0.0, 0.84),
            (0.0145, 0.0056, 0.92),
            (0.0195, 0.0052, 0.98),
            (0.0245, 0.0044, 1.0),
            (0.0270, 0.0039, 0.96),
            (0.0275, 0.0, 0.92),
        ],
        24,
    )

    p = os.path.join(OUT_DIR, "10_plug_dome_boot.glb")
    write_glb(p, [barrel, boot, neon_barrel, neon_boot, pastel_barrel, pastel_boot])
    emitted.append(p)

    # 11. 11_spatial_gyro_gimbal.glb
    g_outer = MeshData("outer_ring")
    add_beveled_torus(g_outer, 0.118, 0.012, 0.010, 48)
    g_mid = MeshData("mid_ring")
    add_beveled_torus(g_mid, 0.094, 0.010, 0.009, 44)
    g_inner = MeshData("inner_ring")
    add_beveled_torus(g_inner, 0.072, 0.009, 0.008, 40)
    pins = MeshData("pivot_pins")
    pin_l = MeshData("p1")
    add_lathe_z(pin_l, [(-0.008, 0.0, 0.7), (-0.008, 0.0045, 0.8), (0.008, 0.0045, 1.0), (0.008, 0.0, 1.0)], 12)
    pin_l.translate(0.104, 0.0, 0.0)
    pin_r = MeshData("p2")
    add_lathe_z(pin_r, [(-0.008, 0.0, 0.7), (-0.008, 0.0045, 0.8), (0.008, 0.0045, 1.0), (0.008, 0.0, 1.0)], 12)
    pin_r.translate(-0.104, 0.0, 0.0)
    pins.merge(pin_l)
    pins.merge(pin_r)
    ferro = MeshData("ferro_core")
    add_uv_sphere(ferro, 0.048, 44, 28)
    p = os.path.join(OUT_DIR, "11_spatial_gyro_gimbal.glb")
    write_glb(p, [g_outer, g_mid, g_inner, pins, ferro])
    emitted.append(p)

    # 12. 12_spatial_ribbon_perc.glb — Watertight 3D curved arch & strip (zero missing faces!)
    rib_arch = MeshData("ribbon_arch")
    add_curved_arch_beam(rib_arch, span_x=0.32, arch_h=0.028, y_offset=0.0, thickness_y=0.012, depth_z=0.034, segs=28)

    rib_anchors = MeshData("ribbon_anchors")
    add_chamfered_box(rib_anchors, 0.038, 0.044, 0.046, 0.005, -0.16, 0.0, 0.0)
    add_chamfered_box(rib_anchors, 0.038, 0.044, 0.046, 0.005, 0.16, 0.0, 0.0)

    rib_strip = MeshData("ribbon_strip")
    add_curved_arch_beam(rib_strip, span_x=0.28, arch_h=0.028, y_offset=0.0085, thickness_y=0.0035, depth_z=0.016, segs=28)

    perc_ring = MeshData("perc_ring")
    add_beveled_torus(perc_ring, 0.072, 0.012, 0.014, 36)
    perc_head = MeshData("perc_head")
    add_lathe_z(
        perc_head,
        [(-0.004, 0.0, 0.6), (-0.004, 0.056, 0.8), (0.004, 0.056, 1.0), (0.004, 0.0, 1.0)],
        32,
    )
    beacon = MeshData("panner_beacon")
    add_beveled_torus(beacon, 0.042, 0.006, 0.008, 28)
    add_uv_sphere(beacon, 0.018, 20, 14)

    p = os.path.join(OUT_DIR, "12_spatial_ribbon_perc.glb")
    write_glb(p, [rib_arch, rib_anchors, rib_strip, perc_ring, perc_head, beacon])
    emitted.append(p)

    # 13. 13_studio_monitor_speaker.glb — Sealed 6-sided cabinet + generous lower control baffle clearance
    cab = MeshData("cabinet_body")
    add_chamfered_box(cab, 0.22, 0.36, 0.19, 0.014, 0.0, 0.0, -0.095)
    baffle = MeshData("baffle_front")
    add_chamfered_box(baffle, 0.20, 0.34, 0.008, 0.003, 0.0, 0.0, 0.004)

    w_rim = MeshData("woofer_rim")
    add_beveled_torus(w_rim, 0.062, 0.009, 0.008, 36, 0.002)
    w_rim.translate(0.0, 0.006, 0.010)

    w_cone = MeshData("woofer_cone")
    # Profile strictly outer -> inner (dr < 0 => +Z outward normals across surround, cone, and dust cap!)
    add_lathe_z(
        w_cone,
        [
            (0.008, 0.059, 0.94),
            (0.011, 0.053, 1.0),
            (0.007, 0.046, 0.88),
            (-0.007, 0.017, 0.68),
            (0.002, 0.012, 0.90),
            (0.005, 0.0, 0.96),
        ],
        40,
    )
    w_cone.translate(0.0, 0.006, 0.004)

    tw = MeshData("tweeter_waveguide")
    # Profile strictly outer -> inner (dr < 0 => +Z outward normals across waveguide and dome!)
    add_lathe_z(
        tw,
        [
            (0.008, 0.028, 0.95),
            (0.010, 0.024, 1.0),
            (0.004, 0.011, 0.80),
            (0.009, 0.007, 0.94),
            (0.011, 0.0, 1.0),
        ],
        32,
    )
    tw.translate(0.0, 0.108, 0.003)

    p = os.path.join(OUT_DIR, "13_studio_monitor_speaker.glb")
    write_glb(p, [cab, baffle, w_rim, w_cone, tw])
    emitted.append(p)

    # 14. 14_rack_ear_handle.glb — Left/Right rack cheek + machined U-bar grab handle
    ear = MeshData("ear_plate")
    add_chamfered_box(ear, 0.020, 0.244, 0.100, 0.004, 0.0, 0.0, -0.044)
    handle = MeshData("grab_handle")
    add_chamfered_box(handle, 0.010, 0.012, 0.038, 0.0025, 0.0, 0.056, 0.024)
    add_chamfered_box(handle, 0.010, 0.012, 0.038, 0.0025, 0.0, -0.056, 0.024)
    add_chamfered_box(handle, 0.012, 0.124, 0.012, 0.003, 0.0, 0.0, 0.043)
    p = os.path.join(OUT_DIR, "14_rack_ear_handle.glb")
    write_glb(p, [ear, handle])
    emitted.append(p)

    return emitted


if __name__ == "__main__":
    files = generate_all()
    print(f"Generated {len(files)} precision CAD .glb parts in {OUT_DIR}")
