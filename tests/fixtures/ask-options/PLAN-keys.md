# view3d-wgpu-plan: drawing the Model tab's 3D view with wgpu instead of VTK on OpenGL

## 6. Questions for the owner

1. **Which route for the midside shading?**
   - **B (I would take this):** a wgpu view beside VTK, quadratic residual after about 4 lanes, VTK gone after
     about 20.
   - A: the GLSL shader in the VTK view, about 3 lanes; wgpu later or never.
   - A now, then B: the peaks this week, the move later, about 1 lane thrown away.
   - C: refine faces now, the renderer decided later.
2. **The wgpu layer?**
   - **wgpu-py with our own WGSL (I would take this).**
   - pygfx: more given, an unstable API, custom shaders through templates.
   - Rust wgpu in meshsurf_rs: an untried Qt embedding.
3. **Where is the setting that picks the view?**
   - **Settings, "3D view: VTK / wgpu", stored with the other settings, off by default, removed at the switch-over
     (I would take this).**
   - An environment variable only, for development.
   - A button on the Model tab.
4. **What do labels, colour bar and legend become in the wgpu view?**
   - **Drawn with QPainter on the presented picture, re-using `model_labels.arrange` (I would take this).**
   - Text rendered in wgpu from a glyph atlas.
   - Qt widgets laid over the view.
5. **Quad faces (8-node):**
   - **true Q8 serendipity shading, with each of the two triangles carrying its quad's (ξ, η) (I would take this).**
   - Shade each triangle as a 6-node triangle with the diagonal's middle taken from the Q8 centre value.
   - Shade only triangle faces quadratically and leave quads linear.

