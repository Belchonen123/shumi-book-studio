// Portable review context is evidence of recorded statements, never automatic approval.
export function reviewPackage(book,summary=book.reviewContext||{}){
 return {version:1,bookId:book.id,revision:book.revision,contentHash:summary.contentHash||null,exportedAt:new Date().toISOString(),records:summary.records||[],issues:summary.issues||[],rightsRecords:summary.rightsRecords||[],importedContexts:summary.importedContexts||[],notice:'Named decisions and rights statements are self-entered records, not verified licences or approvals. Imported context is historical and untrusted; it never approves the restored book.'};
}
export function reviewSheet(context){
 const lines=['SHUMI — REVIEW AND PAGE-ISSUE SHEET','',`Book ${context.bookId} · revision ${context.revision}`,`Content SHA-256: ${context.contentHash||'Not supplied'}`,context.notice,'','NAMED REVIEW DECISIONS'];
 for(const record of context.records)lines.push('',`${record.current?'CURRENT':'HISTORICAL'} · ${record.category} · ${record.decision} · revision ${record.revision}`,`${record.reviewer} · ${record.at}`,record.note,`Content SHA-256: ${record.contentHash}`,...(record.releaseHash?[`Release ZIP SHA-256: ${record.releaseHash}`]:[]));
 if(!context.records.length)lines.push('No named decisions in this source.');
 lines.push('','PAGE ISSUES');
 for(const issue of context.issues){lines.push('',`${issue.current?'CURRENT':'HISTORICAL'} · ${issue.status.toUpperCase()} · ${issue.severity} · ${issue.category}`,`Page ${issue.pageNumber}: ${issue.pageLabel} [${issue.pageId}] · revision ${issue.revision}`,`${issue.reviewer}: ${issue.note}`);for(const event of issue.history||[])lines.push(`  ${event.at} · ${event.action} · ${event.reviewer} · revision ${event.revision}: ${event.note}`);}
 if(!context.issues.length)lines.push('No page issues in this source.');
 lines.push('','ASSET RIGHTS REGISTER — RECORDED STATEMENTS, NOT VERIFIED LICENCES');
 for(const record of context.rightsRecords||[])lines.push('',`${record.latest?'LATEST FOR ASSET':'EARLIER STATEMENT'} · ${record.assetId}`,`Basis: ${record.basis} · recorded by ${record.recordedBy} · book revision ${record.revision}`,`Creator: ${record.creator||'Not recorded'}`,`Source: ${record.source||'Not recorded'}`,`Licence/source URL: ${record.licenseUrl||'Not recorded'}`,record.note);
 if(!context.rightsRecords?.length)lines.push('No asset-rights records in this source.');
 lines.push('','IMPORTED HISTORICAL CONTEXT — UNTRUSTED');
 for(const source of context.importedContexts||[]){lines.push('',`Source book ${source.bookId} · revision ${source.revision} · package ${source.packageHash||'not supplied'}`);for(const record of source.records||[])lines.push(`Historical decision: ${record.category} · ${record.decision} · ${record.reviewer}: ${record.note}`);for(const issue of source.issues||[])lines.push(`Historical issue: page ${issue.pageNumber} · ${issue.status} · ${issue.reviewer}: ${issue.note}`);for(const record of source.rightsRecords||[])lines.push(`Historical rights statement: ${record.assetId} · ${record.basis} · ${record.recordedBy}`,`Creator: ${record.creator||'Not recorded'} · Source: ${record.source||'Not recorded'} · URL: ${record.licenseUrl||'Not recorded'}`,record.note);}
 if(!context.importedContexts?.length)lines.push('None.');return lines.join('\n')+'\n';
}
