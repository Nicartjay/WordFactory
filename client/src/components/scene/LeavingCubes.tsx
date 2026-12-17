import { memo } from "react";
import { LetterCube } from "./LetterCube";
import { cellScale } from "./constants";
import type { LeavingGroup } from "./useTrayResize";

const noop = () => {};

/** The cubes a shrinking tray no longer has room for, bouncing out over the rim. They are not part of the board any more. */
function LeavingCubesImpl({ groups }: { groups: LeavingGroup[] }) {
  return (
    <>
      {groups.map((g) => (
        <group key={g.id} scale={cellScale(g.size)}>
          {g.tiles.map((tile) => (
            <LetterCube
              key={tile.index}
              tile={tile}
              size={g.size}
              fromSize={0}
              fromIndex={-1}
              leaving
              cubeFx={null}
              litIndex={-1}
              tone="prefix"
              shuffleSeq={0}
              rattling={false}
              zeroGravityUntil={0}
              sealVowelsUntil={0}
              onPointerStartCube={noop}
              onPointerEnterCube={noop}
            />
          ))}
        </group>
      ))}
    </>
  );
}

export const LeavingCubes = memo(LeavingCubesImpl);
