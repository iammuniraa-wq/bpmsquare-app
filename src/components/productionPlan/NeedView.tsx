"use client";

import BuildingStage, { StageEmpty } from "./BuildingStage";
import css from "./NeedView.module.css";

/** The building on the whole page. Its side, date and Excel list live in the Site need drawer. */
export default function NeedView() {
  return (
    <div className={css.page}>
      <BuildingStage empty={<StageEmpty />} />
    </div>
  );
}
