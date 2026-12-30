# Atlas terrain from a Factorio save

[Atlas artwork](../atlas.md) · [Shared client](../../architecture/09-shared-client.md) · [Image preparation and reuse](../../architecture/08-processing.md)

**Approved design, not yet available in the published library.** The goal is to open an existing factory save with its matching mod pack and explore the terrain in Atlas without running a graphical client to photograph the world.

Atlas currently [creates a second surface from map generation settings](https://github.com/solarcloud7/clusterio-atlas/blob/21619839c4083682cea80075016381c8dff1866c/docker/seed-data/external_plugins/clusterio_atlas/engine.ts#L920-L942) for an existing world. Its [viewer](https://github.com/solarcloud7/clusterio-atlas/blob/21619839c4083682cea80075016381c8dff1866c/web/index.html#L583-L602) displays a pyramid of rendered images. Even with the same seed, generation history can change which pictures cover the same tile names. A player may also have changed the ground since generation.

The save preserves terrain decisions for generated chunks. Reading those decisions avoids replaying exploration, clearing a duplicate world, taking screenshots and stitching them into a background. A saved placement can refer to the same original texture at every zoom.

## From save to map

```mermaid
flowchart TD
    A["Existing save under Atlas control"] --> B["Asset Library save reader running locally"]
    B --> C["Surfaces and generated chunks"]
    C --> D["Terrain placement records"]
    E["Verified Factorio installation"] --> F["Asset Library"]
    G["Verified mods and settings"] --> F
    F --> H["Resolved tile definitions"]
    F --> I["Original artwork"]
    D --> J["Shared terrain selector"]
    H --> J
    J --> K["Ordered drawing instructions"]
    I --> L["Shared prepared textures"]
    K --> M["Atlas"]
    L --> M
    M --> N["Interactive map"]
    style F fill:#176b4a,color:#fff
    style J fill:#176b4a,color:#fff
    style M fill:#245b91,color:#fff
    style A fill:#805c23,color:#fff
```

Atlas controls access to the save. It runs the library's reader locally, so there is no need to upload a factory to the artwork service. The reader translates supported save formats into stable records. Atlas can store and query those records without understanding Factorio's binary layout.

| Input | What it determines | Owner |
| --- | --- | --- |
| Save snapshot and selected surface | Which chunks exist and which terrain was present at the snapshot | Atlas identifies the snapshot and surface. The library decodes the records. |
| Saved placement | Tile identity, world origin, footprint and base picture variation | Library reader |
| Matching pack revision | Effective tile definitions, including overrides, and verified source files | Asset Library |
| Placements, world coordinates and surrounding materials | Edges, corners, overlapping transitions, masks, shoreline effects and material order | Shared library selector |
| Camera and live observations | Visible region, zoom, changes since the save and entity overlays | Atlas |

For example, a record can identify a four-by-four patch of grass by its origin and picture variation. A viewport may intersect only the right half. Atlas must retrieve the covering patch even when its origin is in another chunk. The selector also needs neighboring materials and any artwork extending into the view. An absent neighbor record means unknown terrain.

### Which versions have to match?

Keep three identities separate.

| Identity | Question it answers | When it cannot be verified |
| --- | --- | --- |
| Current saved map format | Can the reader decode these records and distinguish the surfaces? | Reject the unsupported import before replacing the current map. An older creation header can survive a newer save. |
| World snapshot and surface | Which factory, point in time and surface do the records describe? | Keep the data separate until the association is known. |
| Verified game build and pack revision | Which definitions and artwork should draw those records? | Identify the missing or incompatible revision. Never silently use another pack's artwork. |

Atlas uses one synchronized controller selection for the live map. For an offline or historical save, verify the association with its matching immutable revision before drawing. Opening an archive must not change the controller default. A verified installation can still be needed to resolve a new pack. Opening an already prepared map should require neither a running game nor a client installation in the browser.

The version identifies a candidate reader. Two worlds written by the same build can contain different tables, surfaces and chunks. The reader must locate records by structure, validate boundaries and references, and check coverage across chunk boundaries. It must never require a particular prototype name, surface name or explored area just to open a world.

Treat imported archives as untrusted. Bound decompression and memory use, read the original without modifying it and validate the requested surface before replacing an existing snapshot. Report an unsupported layout, corrupt data and missing artwork separately. If validation fails, preserve the last verified snapshot. Silently regenerating the surface from its seed could display a convincing but different world.

## Drawing on demand

```mermaid
sequenceDiagram
    participant U as User
    participant A as Atlas viewer
    participant D as Atlas API and database
    participant L as Asset Library
    participant G as GPU
    U->>A: Open factory map
    A->>D: Request visible chunks and their surroundings
    D-->>A: Placements and observed changes
    A->>L: Resolve distinct artwork needs for the pinned revision
    L-->>A: Verified resources, shared rules and any gaps
    A->>A: Run the shared terrain selector locally
    A->>G: Draw terrain beneath entity layers
    G-->>U: Display map
    U->>A: Pan east
    A->>D: Request newly visible chunks
    D-->>A: Additional world records
    A->>A: Reuse textures and select newly visible geometry
    A->>G: Draw the expanded view
```

Request distinct resources in batches. Fifty thousand placements of the same prepared picture share that preparation. Coordinates determine selection and placement. They enter the preparation identity only if they change the requested pixels. Reuse follows verified source content and the operation across saves, applications, pack changes and service restarts.

Panning into a new material can require another resource. Returning to known terrain should reuse verified resources. With the library offline, Atlas can draw the records, rules and textures it already has. It must identify missing resources and avoid mixing revisions.

An offline renderer and the browser should consume the same drawing instructions. The offline renderer makes it possible to verify selection, order and appearance independently of browser integration.

| Presentation | Advantage | Cost |
| --- | --- | --- |
| Render map images on demand | Fits the existing raster layer without Factorio screenshots | Each changed region and resolution needs a rendered image |
| Draw textured geometry in a MapLibre custom layer | Reuse original textures across zooms and update only affected geometry | Requires GPU resource management and browser performance checks |

The target is GPU rendering. Atlas owns the camera, texture uploads, visibility, draw execution and interactive map. The library owns the reusable interpretation and preparation. A second permanent background image pipeline is unnecessary.

## Where the data lives

```mermaid
flowchart LR
    subgraph Library["Asset Library"]
        A["Original files"] --> C["Prepared textures"]
        B["Resolved prototypes"] --> D["Versioned visual rules and picture tables"]
    end
    subgraph Atlas["Atlas PostgreSQL"]
        E["Instances and snapshots"] --> F["Surfaces"]
        F --> G["Chunk coordinates"]
        G --> H["Terrain placement records"]
        G --> I["Live world changes"]
    end
    subgraph Browser["Atlas browser"]
        J["Texture cache"]
        K["Visible terrain geometry"]
        L["Map renderer"]
    end
    C --> J
    D --> K
    H --> K
    I --> K
    J --> L
    K --> L
```

PostgreSQL holds compact world state and its verified artwork association. The library stores original and prepared art once. The browser needs only the resources and geometry for the area it is displaying.

## When the world changes

The [current Atlas collector](https://github.com/solarcloud7/clusterio-atlas/blob/21619839c4083682cea80075016381c8dff1866c/docker/seed-data/external_plugins/clusterio_atlas/module/control.lua#L1064-L1098) sends a palette of tile names and 1,024 indices per chunk. Those observations do not identify every saved picture origin, footprint or variation.

| Event | Atlas behavior |
| --- | --- |
| Open an existing save | Use verified saved placement records for generated terrain. Keep unexplored areas distinct from missing data. |
| A player places concrete or landfill | Apply the observed change once. Reevaluate affected transitions and neighboring chunks. Avoid drawing a second floor overlay for a change already in the snapshot. |
| A player explores a new chunk | Show available observations as provisional when exact placement is unknown. Reconcile with the next verified save. |
| Load a newer snapshot | Associate it with the correct world and surface. Keep observations newer than the snapshot and invalidate affected geometry. |

Exact live placement before the next save remains open. A seed can help predict unexplored terrain. It cannot certify a placement already chosen by the game.

## First end-to-end proof

Start with one real factory save and its matching verified revision, entirely offline. Open generated terrain beneath the existing entity layers, pan across chunk boundaries, zoom, close and reopen. Compare the same views with existing independent Factorio references. Check separately that the renderer used no screenshot inputs and that reopening did no repeated artwork preparation.

Before claiming compatibility with a format, check independent worlds created on that build and worlds upgraded to it. Verify surface identity, tile names and picture placement separately. Reject an unsupported format and a mismatched pack without replacing the last verified map. Broader support requires multiple surfaces, other planets, modded terrain and live updates. Shoreline rendering must work without measurements from a diagnostic capture. Browser memory, frame rate and transfer costs still need measurement.

The same design can serve historical saves and downloaded worlds once their formats and artwork associations are supported.
