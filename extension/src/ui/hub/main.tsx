import {render} from "preact";
import "../../styles/tokens.css";
import "../../styles/base.css";
import "../../styles/components.css";
import "../../styles/hub.css";
import {initThemeSync} from "../../js/core/theme.js";
import {HubApp} from "./HubApp";

initThemeSync();

const root = document.getElementById("app");
if (root) render(<HubApp />, root);
