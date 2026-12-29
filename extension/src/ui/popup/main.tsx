import {render} from "preact";
import "../../styles/tokens.css";
import "../../styles/base.css";
import "../../styles/components.css";
import "../../styles/popup.css";
import {initThemeSync} from "../../js/core/theme.js";
import {PopupApp} from "./PopupApp";

initThemeSync();

const root = document.getElementById("app");
if (root) render(<PopupApp />, root);
