import {createRoot} from "react-dom/client";
import {ArticleImageViewer} from "./src/components/public/article-image-viewer";
createRoot(document.querySelector("main")).render(<><div data-article-content=""><img src="/fixture.svg" alt="Diagram" style={{width:"90vw"}}/></div><ArticleImageViewer revision="synthetic"/></>);
