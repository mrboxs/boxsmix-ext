export const extraColumnGridStyles = `
    div[data-sp-grid] .main-trackList-trackListHeaderRow,div[data-sp-grid] .main-trackList-trackListRowGrid,div[data-sp-grid] .main-trackList-trackListRow,div[data-sp-grid] [role="row"]:has([role="columnheader"]),div[data-sp-grid] [role="row"]>div:has([role="gridcell"]),div[data-sp-grid] [role="row"]:has(>[role="gridcell"]){grid-template-columns:var(--sp-grid-template)!important;column-gap:var(--sp-grid-gap,16px)!important}
    div[data-sp-grid] .main-trackList-trackListRowGrid>.main-trackList-rowSectionEnd,div[data-sp-grid] .main-trackList-trackListHeaderRow>.main-trackList-rowSectionEnd{grid-column:last!important}
    div[data-sp-grid="rec"] [role="row"]>div:has([role="gridcell"])>:first-child,div[data-sp-grid="rec"] [role="row"]:has(>[role="gridcell"])>:first-child,div[data-sp-grid="rec"] .main-trackList-trackListRow>:first-child{grid-column:1 / 3!important}
    [data-sp-overflow-hidden="true"]{display:none!important}
    .sp-col-resizing{user-select:none!important}
    .sp-extra-col-header,.sp-extra-col-cell,.boxsmix-column,.boxsmix-second-column{display:flex;align-items:center;justify-content:center;width:100%;min-width:0;position:relative;box-sizing:border-box}
    .sp-extra-col-header{height:100%;padding-inline:0;overflow:visible!important}
    .sp-extra-col-header>:not(:last-child){margin-inline-end:0!important}
    .sp-extra-col-cell{color:var(--text-subdued,var(--spice-subtext,#b3b3b3));overflow:visible;padding-inline:0}
    .sp-extra-col-cell:not([data-sp-align="left"]):not([data-sp-align="right"]) .sp-extra-col-val{margin-inline-start:calc(8px - var(--sp-grid-gap,16px));margin-inline-end:16px;max-width:calc(100% + var(--sp-grid-gap,16px) - 24px)}
    .sp-extra-col-header[data-sp-align="left"],.sp-extra-col-cell[data-sp-align="left"]{padding-inline:0 12px}
    .sp-extra-col-cell[data-sp-align="left"]{overflow:hidden;justify-content:flex-start}
    .sp-extra-col-cell[data-sp-align="left"] .sp-extra-col-val{text-align:left}
    .sp-extra-col-cell[data-sp-align="right"]{justify-content:flex-end}
    .sp-extra-col-cell[data-sp-align="right"] .sp-extra-col-val{text-align:right;margin-inline-start:calc(8px - var(--sp-grid-gap,16px));margin-inline-end:calc(var(--sp-grid-gap,16px) + 4px);max-width:calc(100% - 12px)}
    .sp-extra-col-cell[data-sp-numeric="true"] .sp-extra-col-val{font-variant-numeric:tabular-nums}
    .sp-extra-col-cell:has(.boxsmix-failed-cell),.sp-extra-col-val:has(.boxsmix-failed-cell){overflow:visible!important}
    .sp-extra-col-val{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;font-weight:400;color:inherit;text-align:center}
    .sp-extra-col-val.sp-col-clickable{cursor:pointer}
    .sp-extra-col-val.sp-col-clickable:hover{text-decoration:underline;color:var(--spice-text,#fff)}
    div[data-sp-grid] [data-sp-before-extra="true"]{position:relative}
    div[data-sp-grid] [data-sp-before-extra="true"]>.main-trackList-column{overflow:hidden;min-width:0}
    div[data-sp-grid] [data-sp-before-extra="true"]>.main-trackList-rowSeperator{flex-shrink:0;z-index:3;user-select:none;touch-action:none}
    .sp-col-resizer{position:absolute!important;inset-inline-start:auto;inset-inline-end:0!important;top:50%;transform:translateY(-50%);width:8px;height:50%;cursor:col-resize;z-index:3;user-select:none;touch-action:none;margin-inline-start:0!important}
    .sp-artist-header-row [role="columnheader"]{position:relative;height:100%;min-width:0;box-sizing:border-box;overflow:visible!important}
    .sp-artist-header-row [role="columnheader"]>:not(:last-child){margin-inline-end:0!important}
    .main-trackList-trackListHeader:hover .sp-col-resizer,.main-trackList-trackListHeader:focus-within .sp-col-resizer,.sp-col-resizing .sp-col-resizer,.sp-col-resizing .main-trackList-rowSeperator{background:linear-gradient(rgba(var(--spice-rgb-text,255,255,255),.3),rgba(var(--spice-rgb-text,255,255,255),.3)) 50%/1px 100% no-repeat}
    .sp-col-resizer:hover,.sp-col-resizer.sp-resizer-active,.main-trackList-rowSeperator.sp-resizer-active{background:linear-gradient(rgba(var(--spice-rgb-text,255,255,255),.75),rgba(var(--spice-rgb-text,255,255,255),.75)) 50%/1.5px 100% no-repeat!important}
    .sp-artist-header-wrapper{position:static;margin:0 0 8px;padding:0;height:auto;border-bottom:none}
    .sp-artist-header-row{display:grid!important;height:36px;padding:0 16px;align-items:center;box-sizing:border-box;color:var(--text-subdued,var(--spice-subtext,#b3b3b3))}
    .sp-artist-plays-hdr{display:block;width:11ch;max-width:100%;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums;color:inherit}
    .boxsmix-column-header{grid-row:1;grid-column:2;justify-self:center;cursor:pointer!important;background:transparent!important;border:none!important;padding:0!important;margin:0!important;outline:none!important;box-shadow:none!important;transform:none!important;display:inline-flex;align-items:center;justify-content:center;gap:4px;color:var(--text-subdued,#b3b3b3)!important;font-size:.875rem;font-weight:400;text-align:start;max-width:100%;min-width:0;transition:color .15s ease}
    .boxsmix-column-header:hover .boxsmix-col-title,.boxsmix-column-header:hover>span:not(.boxsmix-sort-arrow),.sp-extra-col-header.sp-col-menu-open .boxsmix-col-title{color:var(--text-base,#fff)!important}
    .boxsmix-col-title{text-align:start}
    .boxsmix-col-header-wrap{position:relative;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,auto) minmax(0,1fr);align-items:center;width:100%;height:100%;min-width:0;overflow:hidden}
    .sp-extra-col-header.sp-hdr-tight-hover>.boxsmix-col-header-wrap{grid-template-columns:var(--sp-hdr-lock-left,0px) fit-content(max(0px,calc(100% - var(--sp-hdr-lock-left,0px) - 16px))) 16px}
    .sp-extra-col-header.sp-hdr-tight-hover .boxsmix-column-header{justify-self:start;justify-content:flex-start}
    .boxsmix-sort-arrow{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;width:16px;height:16px;color:var(--text-bright-accent,#1ed760)}
    .boxsmix-sort-arrow:empty{display:none}
    .boxsmix-sort-arrow svg{width:16px;height:16px;fill:currentColor;display:block}
    .boxsmix-col-menu-btn{grid-row:1;grid-column:3;justify-self:start;display:none;position:relative;width:16px;min-width:0;height:22px;padding:0 0 0 2px;margin:0;border:none;background:transparent;color:var(--text-subdued,#b3b3b3);cursor:pointer;align-items:center;justify-content:center;opacity:0;pointer-events:none;transition:opacity .16s ease,color .15s ease;outline:none;z-index:2}
    .sp-sortable-col .boxsmix-col-menu-btn{display:inline-flex}
    .sp-sortable-col:hover .boxsmix-col-menu-btn,.sp-sortable-col.sp-col-menu-open .boxsmix-col-menu-btn,.sp-sortable-col.sp-col-loading .boxsmix-col-menu-btn{opacity:1;pointer-events:auto}
    .boxsmix-col-menu-btn:hover,.sp-sortable-col.sp-col-menu-open .boxsmix-col-menu-btn{color:#fff}
    .sp-col-dots-svg{width:14px;height:14px;display:block;overflow:visible;transition:opacity .15s ease,transform .15s ease}
    .sp-col-dots-group{transform-origin:8px 8px}
    .sp-col-dot{transition:transform .28s cubic-bezier(.34,1.56,.64,1)}
    .sp-sortable-col.sp-col-loading .sp-col-dots-group{animation:spColDotsSpin .9s linear infinite}
    .sp-sortable-col.sp-col-loading .sp-col-dot-1{transform:translate(0px,-0.1px)}
    .sp-sortable-col.sp-col-loading .sp-col-dot-2{transform:translate(3.98px,2.3px)}
    .sp-sortable-col.sp-col-loading .sp-col-dot-3{transform:translate(-3.98px,-2.2px)}
    .sp-col-abort-svg{position:absolute;left:calc(50% + 1px);top:50%;width:12px;height:12px;transform:translate(-50%,-50%) scale(.6);opacity:0;pointer-events:none;transition:opacity .14s ease,transform .14s ease}
    .sp-sortable-col.sp-col-loading .boxsmix-col-menu-btn:hover .sp-col-dots-svg,.sp-sortable-col.sp-col-loading .boxsmix-col-menu-btn.sp-col-aborting .sp-col-dots-svg{opacity:.14}
    .sp-sortable-col.sp-col-loading .boxsmix-col-menu-btn:hover .sp-col-abort-svg,.sp-sortable-col.sp-col-loading .boxsmix-col-menu-btn.sp-col-aborting .sp-col-abort-svg{opacity:1;transform:translate(-50%,-50%) scale(1)}
    .sp-extra-col-header:not([data-sp-align="left"]):not([data-sp-align="right"])>.boxsmix-col-header-wrap{flex:1 1 0%;width:auto;margin-inline-start:calc(8px - var(--sp-grid-gap,16px));margin-inline-end:16px!important}
    .sp-extra-col-header:not([data-sp-align="left"]):not([data-sp-align="right"]).sp-hdr-tight-hover>.boxsmix-col-header-wrap{margin-inline-end:10px!important}
    .sp-extra-col-header[data-sp-align="left"]>.boxsmix-col-header-wrap{grid-template-columns:minmax(0,auto) minmax(0,1fr)}
    .sp-extra-col-header[data-sp-align="left"] .boxsmix-column-header{grid-column:1;justify-self:start;justify-content:flex-start}
    .sp-extra-col-header[data-sp-align="left"] .boxsmix-col-menu-btn{grid-column:2;justify-self:start}
    .sp-extra-col-header[data-sp-align="left"].sp-hdr-tight-hover>.boxsmix-col-header-wrap{grid-template-columns:minmax(0,1fr) 16px}
    .sp-extra-col-header[data-sp-align="right"]>.boxsmix-col-header-wrap{flex:1 1 0%;width:auto;margin-inline-start:calc(8px - var(--sp-grid-gap,16px));margin-inline-end:calc(var(--sp-grid-gap,16px) + 4px)!important;grid-template-columns:minmax(0,1fr) minmax(0,auto)}
    .sp-extra-col-header[data-sp-align="right"] .boxsmix-column-header,.sp-extra-col-header[data-sp-align="right"].sp-hdr-tight-hover .boxsmix-column-header{grid-column:2;justify-self:end;justify-content:flex-end;flex-direction:row-reverse}
    .sp-extra-col-header[data-sp-align="right"] .boxsmix-col-menu-btn{grid-column:1;justify-self:end;padding:0 2px 0 0}
    .sp-extra-col-header[data-sp-align="right"] .sp-col-abort-svg{left:calc(50% - 1px)}
    .sp-extra-col-header[data-sp-align="right"].sp-hdr-tight-hover>.boxsmix-col-header-wrap{grid-template-columns:16px minmax(0,1fr)}
    @keyframes spColDotsSpin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
`

export const extraColumnSettingsStyles = `
      .ec-summary-pill{background:#262626;border:1px solid #3a3a3a;color:#999;border-radius:14px;padding:3px 10px;font-size:12px;font-weight:500;cursor:pointer;max-width:175px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;transition:all .15s}
      .ec-summary-pill.on{color:#e6e6e6;border-color:#4a4a4a;background:#2c2c2c}
      .ec-summary-pill:hover{border-color:#1ed760;color:#fff;background:#323232}
`
