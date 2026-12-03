// Only authored messages leave the provider/job boundary. Never persist an
// exception message, response body, stack, credential or arbitrary error code.
const reasons=Object.freeze({
 local_authorization_cap:'The local authorization cap blocked this request before it was sent. Review committed reservations or adjust the cap in Costs & sales, then resume explicitly.',
 local_reservation_unknown:'The local authorization cap needs a positive per-request reservation before this request can be sent. Set it in Costs & sales, then resume explicitly.',
 local_ledger_storage:'The local request register could not be saved, so this request was not sent. Restore local storage access before resuming.',
 invalid_manuscript:'The AI manuscript was missing required scenes, notes or publishing metadata. Nothing was saved.',
 invalid_manuscript_scenes:'The AI manuscript did not contain the required scenes with complete text, illustration briefs and source labels. Nothing was saved.',
 invalid_manuscript_keywords:'The AI manuscript did not provide exactly seven valid keyword phrases, each at most 50 characters. Nothing was saved.',
 invalid_manuscript_questions:'The AI manuscript did not provide three complete discussion questions. Nothing was saved.',
 invalid_manuscript_note:'The AI manuscript did not provide a valid caregiver note. Nothing was saved.',
 invalid_manuscript_cast:'The AI manuscript did not provide a valid character consistency guide. Nothing was saved.',
 invalid_manuscript_description:'The AI manuscript did not provide a valid book description. Nothing was saved.',
 invalid_manuscript_craft:'The manuscript craft notes were incomplete. Nothing was saved.',
 missing_api_key:'No OpenAI API key is configured. Set up the key in this local workspace before resuming.',
 api_key_rejected:'OpenAI rejected the configured API key. Check the saved key and its project before retrying.',
 model_access_denied:'This OpenAI project cannot use the requested model. Check project permissions and any verification requirement.',
 provider_limit:'OpenAI reported a quota or rate limit. Check project billing and request limits before retrying.',
 provider_timeout:'The AI request timed out before a confirmed result was received. Check the saved progress and connection before retrying.',
 provider_connection:'The AI connection failed before a confirmed result was received. Check the connection before retrying.',
 provider_unavailable:'The AI provider could not complete the request. Check provider availability before retrying.',
 provider_request_rejected:'The AI provider rejected the request. Review the selected generation settings before retrying.',
 incomplete_response:'The AI returned an incomplete result. The unfinished result was not adopted; review the brief and saved progress before retrying.',
 invalid_response:'The AI returned an unreadable result. The result was not adopted.',
 invalid_image:'The AI did not return a valid supported PNG. No replacement image was saved.',
 invalid_style_reference:'The selected visual style needs its saved supported PNG reference. Restore or reselect that style before generating artwork.',
 image_prompt_too_long:'The combined image directions are too long. Shorten character details, source notes or publisher style guidance before retrying.',
 writing_context_too_long:'The combined writing context is too long. Shorten source notes or publisher guidance before retrying.',
 invalid_source_reference:'A generated or saved source citation is invalid or outside the supported passage. Review the selected story and source references before continuing.',
 duplicate_scenes:'Complete duplicate scenes remain after revision. Review the saved manuscript and its planned beats before retrying.',
 invalid_writing_result:'The writing stage returned an incomplete or invalid editorial result. The result was not adopted; review the writing-stage details before retrying.',
 unsaved_result:'The generation step did not confirm a durable saved result. Check the saved progress before authorizing another attempt.',
 unknown_generation_failure:'The generation step failed without a confirmed saved result. The cause could not be classified safely.'
});

export function generationError(code){
 const safe=Object.hasOwn(reasons,code)?code:'unknown_generation_failure';
 return Object.assign(new Error(reasons[safe]),{generationCode:safe});
}

export function describeGenerationFailure(error){
 let code=Object.hasOwn(reasons,error?.generationCode)?error.generationCode:null;
 const localCodes={AUTHORIZATION_CAP:'local_authorization_cap',UNKNOWN_RESERVATION:'local_reservation_unknown',STORAGE_ERROR:'local_ledger_storage'};
 if(!code&&Object.hasOwn(localCodes,error?.code))code=localCodes[error.code];
 const message=typeof error?.message==='string'?error.message:'';
 if(!code){
  const rules=[
   [/^Save OPENAI_API_KEY in the workspace/, 'missing_api_key'],
   [/^The API key was rejected\./, 'api_key_rejected'],
   [/^This project does not have access to the requested model\./, 'model_access_denied'],
   [/^The API quota or rate limit was reached\./, 'provider_limit'],
   [/^The AI request timed out\./, 'provider_timeout'],
   [/^The AI connection failed before a result was received\./, 'provider_connection'],
   [/^OpenAI request failed \(5\d\d\)\./, 'provider_unavailable'],
   [/^OpenAI request failed \(4\d\d\)\./, 'provider_request_rejected'],
   [/^The (?:manuscript response|writing stage) was incomplete\./, 'incomplete_response'],
   [/^The (?:AI provider returned an unreadable response|writing stage returned unreadable data)\./, 'invalid_response'],
   [/^(?:No valid .{1,60} was returned\.|The AI provider did not return a valid PNG header\.|The returned image dimensions are invalid\.)/, 'invalid_image'],
   [/^(?:The selected visual style needs its saved PNG reference|The saved visual-style reference|Save the selected reference style before generating artwork)/, 'invalid_style_reference'],
   [/^These combined image directions are too long\./, 'image_prompt_too_long'],
   [/^The connected writing context is too long\./, 'writing_context_too_long'],
   [/^Scene \d+ has an invalid or unsupported .{1,40} reference:/, 'invalid_source_reference'],
   [/^Writing pipeline: complete duplicate scenes remain after revision\./, 'duplicate_scenes'],
   [/^Writing pipeline:/, 'invalid_writing_result'],
   [/^The manuscript did not contain the required scenes, notes and metadata\./, 'invalid_manuscript'],
   [/^The manuscript craft notes were incomplete\./, 'invalid_manuscript_craft']
  ];
  code=rules.find(([pattern])=>pattern.test(message))?.[1]||((error instanceof SyntaxError)?'invalid_response':error?.code==='RESULT_NOT_SAVED'?'unsaved_result':'unknown_generation_failure');
 }
 return {errorCode:code,error:reasons[code]};
}
