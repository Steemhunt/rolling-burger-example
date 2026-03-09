import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("BurgerDeconstructor", (m) => {
  const signerAddress = m.getParameter("signerAddress");
  const chefAddress = m.getParameter("chefAddress");
  const treasuryWallet = m.getParameter("treasuryWallet");

  const burgerDeconstructor = m.contract("BurgerDeconstructor", [
    signerAddress,
    chefAddress,
    treasuryWallet,
  ]);

  return { burgerDeconstructor };
});
