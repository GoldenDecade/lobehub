import { shallow } from 'zustand/shallow';
import { createWithEqualityFn } from 'zustand/traditional';

import { createDevtools } from '../middleware/createDevtools';
import { expose } from '../middleware/expose';
import { initialState, type SideQuestionState } from './initialState';

const devtools = createDevtools('sideQuestion');

export const useSideQuestionStore = createWithEqualityFn<SideQuestionState>()(
  devtools(() => initialState),
  shallow,
);

expose('sideQuestion', useSideQuestionStore);
