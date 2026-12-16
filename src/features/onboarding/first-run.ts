import type { QuestionnaireData } from './Questionnaire';

type QuestionnaireResponse = ({enabled:true} & QuestionnaireData) | {enabled:false};
export type FirstRun = {userId:string; phase:'ready'|'consent'} | {userId:string; phase:'questions'; data:QuestionnaireData} | {userId:string; phase:'error'; message:string};

export async function accountFirstRun(
  userId:string, checkConsent:()=>Promise<boolean>, readQuestions:()=>Promise<QuestionnaireResponse>,
): Promise<FirstRun> {
  if (!await checkConsent()) return {userId,phase:'consent'};
  const data = await readQuestions();
  if (data.enabled === false) return {userId,phase:'ready'};
  if (data.version !== 2 || data.questions?.length !== 6) throw Error('온보딩 정보를 확인하지 못했어요.');
  return data.answers ? {userId,phase:'ready'} : {userId,phase:'questions',data};
}
