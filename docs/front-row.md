# The front row along the three lines

The buildings, walls, plants and ground right beside the Blue Line are placed from notes made by eye, on both
sides, from Aluva to Thrippunithura Terminal. So are those beside the Pink Line, from Palarivattom to Infopark,
and those beside the planned airport line where it follows a street.
Everything behind them comes from the map and is filled in at random.

Nothing is noted between 22,900 and 23,290 m, just past Vyttila station. That stretch looks as the map has it.
Inside Infopark, from about 9,700 m on the Pink Line, little could be seen: many of the notes there are estimates, and nothing
is noted on the right-hand side from 9,816 to 9,950 m. The barriers of the metro works are left out.

On the airport line the notes run from 770 to 8,480 m. Before that, the Blue Line's own scenery north of Aluva stands
beside the highway. Past Kariyad the line follows the road to the airport for about 350 m, and from there on, down
the ramp, through the cutting and in the tunnel, it runs beside no street, so everything stays as the map has it.
Between about 3,500 and 6,600 m the real highway lies up to 6 m to the right of the mapped one that the game draws, so
the notes there are moved sideways to keep each thing at its real distance from the road. The old concrete arches
beside the Mangalapuzha bridge are left out.

| File | What it does |
|---|---|
| `public/data/frontage.json` | The notes, ordered by distance along the line |
| `public/data/pink_frontage.json` | The same for the Pink Line |
| `public/data/airport_frontage.json` | The same for the airport line |
| `src/world/frontagePlan.ts` | Fits the notes to the map: mapped outlines where there are any, free plots elsewhere |
| `src/world/frontageModels.ts` | Shapes for each kind of building, roof, wall and hoarding |
| `src/world/frontageTextures.ts` | Painted textures, invented shop boards and the lettering sheet |
| `src/world/frontage.ts` | Materials, night and rain, and building one stretch at a time |
| `src/world/pinkPlan.ts`, `src/world/pinkScenery.ts` | Fit the Pink Line's notes to its road and slopes |
| `src/world/airportPlan.ts`, `src/world/airportScenery.ts` | The same for the airport line, which stands on flat ground |
| `src/world/airportRoad.ts` | How far the road and the stations reach on each side of the airport line |

## Notes

`d` is the side (`L` or `R` when driving to Thrippunithura), `a` and `b` are metres from Aluva, and `r` is metres
from the middle of the road. On the Pink Line, `a` and `b` are metres from JLN Stadium, seen when driving to Infopark.
On the airport line, they are metres from Aluva, seen when driving to the airport, and `r` is measured from the line itself.

- **buildings:** use `t`, floors `f`, depth `dep`, wall and accent colours `w` and `x`, `roof`, details `g`, the
  `trade` of the shops, and the name `n` for landmarks only. `at` is a point inside the mapped outline, if the map has it.
- **edges:** walls, fences, hedges and gates, with height `h`.
- **grounds:** paving, tiles, soil, grass, wild growth or parking between the footpath and the buildings.
- **trees:** kind `t` and height `h`; `n` of them between `a` and `b`.
- **things:** hoardings, masts, bus shelters, transformers and waiting autos. A hoarding needs clear ground for its
  whole board, so one that would cut into a building is left out.

## Rules

- Hospitals, hotels, malls and places of worship keep their names, in plain lettering. Ordinary shops get an invented
  board of the same trade, never their own name.
- Nothing random stands on the noted strip. `isFront` tells the infill houses and the plants where it is.
- What is modelled by hand (`landmarks.ts`, `brandStores.ts`, `airportSites.ts` and the others) comes first; notes that fall on it are skipped.
- `src/world/__tests__/frontagePlan.test.ts` checks for gaps along the line, and that nothing stands on the road, a
  station, the railway or another building. `pinkFrontage.test.ts` does the same for the Pink Line, and checks that
  buildings stand on the slope of the street. `airportFrontage.test.ts` checks the airport line, its columns included.
